import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import {
  Link,
  Navigate,
  useLocation,
  useNavigate,
  useParams,
} from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import {
  DEFAULT_PET_PROFILE,
  isPetEditable,
  PET_AGE_MAX,
  PET_ALONE_TIME_VALUES,
  PET_BREED_MAX_LENGTH,
  PET_COMPATIBILITY_TARGETS,
  PET_COMPATIBILITY_VALUES,
  PET_DESCRIPTION_MAX_LENGTH,
  PET_LOCATIONS,
  PET_NAME_MAX_LENGTH,
  PET_SEXES,
  PET_SPECIES,
  type CreatePetInput,
  type Pet,
} from '@pet-adoption/models';

import { FieldError } from '@/components/field-error';
import { PageHeader } from '@/components/page-header';
import { RequiredFieldsNote } from '@/components/required-fields-note';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';

import { ApiError } from '../../../lib/api-client';
import { getErrorMessage } from '../../../lib/get-error-message';
import { useFormValidation } from '../../../lib/use-form-validation';
import { FormApiError } from '../../auth/components/form-api-error';
import { useCurrentUser } from '../../auth/hooks/use-current-user';
import { createPet } from '../api/create-pet';
import { getPet } from '../api/get-pet';
import {
  addPetImages,
  deletePetImage,
  setMainPetImage,
} from '../api/pet-image';
import { petQueryKeys } from '../api/pet-query-keys';
import { updatePet } from '../api/update-pet';
import { useLocationOptions } from '../hooks/use-location-options';
import {
  NO_IMAGE_CHANGE,
  PetImagesField,
  type PetImagesChange,
} from '../components/pet-images-field';
import { isPetOwner } from '../utils/is-pet-owner';

// Load errors that mean "there is no such pet" (a malformed id included).
const NOT_FOUND_CODES = ['PET_NOT_FOUND', 'INVALID_PET_ID'];

// The form keeps every value flat (one state key per control); the submit
// handler builds the nested API input from it.
const petFormSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'form.validation.nameRequired')
    .max(PET_NAME_MAX_LENGTH, 'form.validation.nameTooLong'),
  species: z.enum(PET_SPECIES),
  age: z
    .string()
    .trim()
    .min(1, 'form.validation.ageRequired')
    .refine(
      (value) => Number.isInteger(Number(value)) && Number(value) >= 0,
      'form.validation.ageInvalid',
    )
    // Only for whole numbers, so "abc" gets just the message above.
    .refine(
      (value) =>
        !Number.isInteger(Number(value)) || Number(value) <= PET_AGE_MAX,
      'form.validation.ageTooHigh',
    )
    .transform(Number),
  description: z
    .string()
    .trim()
    .min(1, 'form.validation.descriptionRequired')
    .max(PET_DESCRIPTION_MAX_LENGTH, 'form.validation.descriptionTooLong'),
  // A string in the form ('' until chosen); the API needs one of the ids.
  location: z
    .string()
    .pipe(z.enum(PET_LOCATIONS, 'form.validation.locationRequired')),
  sex: z.enum(PET_SEXES),
  breed: z
    .string()
    .trim()
    .max(PET_BREED_MAX_LENGTH, 'form.validation.breedTooLong'),
  children: z.enum(PET_COMPATIBILITY_VALUES),
  dogs: z.enum(PET_COMPATIBILITY_VALUES),
  cats: z.enum(PET_COMPATIBILITY_VALUES),
  aloneTime: z.enum(PET_ALONE_TIME_VALUES),
});

type FormValues = z.input<typeof petFormSchema>;
type FieldName = keyof FormValues;

const initialValues: FormValues = {
  name: '',
  species: 'dog',
  age: '',
  description: '',
  location: '',
  sex: DEFAULT_PET_PROFILE.sex,
  breed: DEFAULT_PET_PROFILE.breed,
  ...DEFAULT_PET_PROFILE.compatibility,
  aloneTime: DEFAULT_PET_PROFILE.aloneTime,
};

const toPetInput = ({
  children,
  dogs,
  cats,
  ...rest
}: z.output<typeof petFormSchema>): CreatePetInput => ({
  ...rest,
  compatibility: { children, dogs, cats },
});

// A native legend sits on the fieldset border; floating it puts it inside
// the card like a heading (the content after it uses `clear-both`).
const legendClassName = 'float-left mb-4 w-full text-lg font-semibold';

/**
 * The saved id of the chosen main photo. New files are added after the
 * existing photos in the order chosen, so a new file's photo is found by its
 * position among the last `add.length` photos of the upload response.
 */
const getMainImageId = (
  { add, main }: PetImagesChange,
  saved: Pet,
): string | undefined => {
  if (main?.kind === 'existing') {
    return main.id;
  }

  if (main?.kind === 'new') {
    const uploaded = saved.images.slice(saved.images.length - add.length);
    return uploaded[add.indexOf(main.file)]?._id;
  }

  return undefined;
};

const PetFormPage = () => {
  const { t } = useTranslation('pets');
  const { t: tCommon } = useTranslation('common');
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const { id } = useParams();
  const isEditing = Boolean(id);
  const { data: currentUser, isPending: isUserPending } = useCurrentUser();
  const locationOptions = useLocationOptions();

  const [values, setValues] = useState<FormValues>(initialValues);
  const [imageChange, setImageChange] =
    useState<PetImagesChange>(NO_IMAGE_CHANGE);

  const {
    data: existingPet,
    isPending: isPetPending,
    isError: isPetError,
    error: petError,
    isFetching: isPetFetching,
    refetch: refetchPet,
  } = useQuery({
    queryKey: petQueryKeys.detail(id ?? ''),
    queryFn: () => {
      if (!id) {
        throw new Error('Pet ID is required');
      }

      return getPet(id);
    },
    enabled: isEditing,
  });

  const mutation = useMutation({
    meta: { skipGlobalErrorToast: true },

    // The pet is saved first; photos need the pet's id. Removals run before
    // additions, so freed slots can be reused within the 5-photo limit; the
    // chosen main photo is moved to the front last. If a photo step fails,
    // the pet stays saved and the user is told about the photos.
    mutationFn: async ({
      input,
      images,
    }: {
      input: CreatePetInput;
      images: PetImagesChange;
    }) => {
      const pet = id ? await updatePet(id, input) : await createPet(input);

      try {
        for (const imageId of images.removeIds) {
          await deletePetImage(pet._id, imageId);
        }

        let saved = pet;

        if (images.add.length > 0) {
          saved = await addPetImages(pet._id, images.add);
        }

        const mainId = getMainImageId(images, saved);

        if (mainId && saved.images[0]?._id !== mainId) {
          await setMainPetImage(pet._id, mainId);
        }
      } catch (imageError) {
        return { pet, imageError };
      }

      return { pet, imageError: null };
    },

    onError: async (error) => {
      // The pet was adopted after the form opened: refresh it, which swaps
      // the form for the read-only message.
      if (error instanceof ApiError && error.code === 'PET_ADOPTED') {
        await queryClient.invalidateQueries({ queryKey: petQueryKeys.all });
      }
    },

    onSuccess: async ({ pet, imageError }) => {
      // Every list page and this pet's detail may have changed.
      await queryClient.invalidateQueries({ queryKey: petQueryKeys.all });

      if (imageError) {
        toast.error(
          t('form.imageSaveFailed', {
            reason: getErrorMessage(imageError, t('form.imageSaveError')),
          }),
        );
      } else {
        toast.success(
          isEditing ? t('form.updateSuccess') : t('form.createSuccess'),
        );
      }

      // Keep the list state the edit page was opened with (see "Back to pets").
      navigate(`/pets/${pet._id}`, { state: location.state });
    },
  });

  const validation = useFormValidation({
    schema: petFormSchema,
    values,
    serverError: mutation.error,
    translate: (key) => t(key),
  });
  const { reset: resetValidation } = validation;

  useEffect(() => {
    if (!existingPet) {
      return;
    }

    setValues({
      name: existingPet.name,
      species: existingPet.species,
      age: String(existingPet.age),
      description: existingPet.description,
      // Pets listed before locations existed: the owner must choose one.
      location: existingPet.location ?? '',
      sex: existingPet.sex,
      breed: existingPet.breed,
      ...existingPet.compatibility,
      aloneTime: existingPet.aloneTime,
    });
    resetValidation();
  }, [existingPet, resetValidation]);

  const updateField = (field: FieldName, value: string) => {
    const nextValues = { ...values, [field]: value };
    setValues(nextValues);
    validation.fieldChanged(field, nextValues);
    // Clears the form-level error; server field errors are kept per field.
    mutation.reset();
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    mutation.reset();

    const data = validation.validateForSubmit();

    if (data) {
      // Always send the full pet (PUT replaces it); photos are saved separately.
      mutation.mutate({ input: toPetInput(data), images: imageChange });
    }
  };

  const getFieldError = validation.getError;

  const controlProps = (field: FieldName, describedBy?: string) => {
    const error = getFieldError(field);
    const ids = [describedBy, error ? `${field}-error` : undefined]
      .filter(Boolean)
      .join(' ');

    return {
      id: field,
      name: field,
      value: values[field],
      onBlur: () => validation.fieldBlurred(field),
      'aria-invalid': Boolean(error),
      'aria-describedby': ids || undefined,
    };
  };

  if (isUserPending || (isEditing && isPetPending)) {
    return <p>{t('loading')}</p>;
  }

  // Signed out (or the session expired during a save): sign in, then return.
  if (!currentUser) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }

  if (isEditing && (isPetError || !existingPet)) {
    // Only a missing pet is "not found"; network and server errors may pass,
    // so they get the real reason and a retry.
    const isMissing =
      petError instanceof ApiError && NOT_FOUND_CODES.includes(petError.code);

    return (
      <section className="space-y-4">
        <p role="alert">
          {isMissing
            ? t('notFound')
            : getErrorMessage(petError, t('form.loadError'))}
        </p>

        <div className="flex gap-3">
          {!isMissing && (
            <Button
              variant="outline"
              onClick={() => void refetchPet()}
              disabled={isPetFetching}
            >
              {tCommon('actions.retry')}
            </Button>
          )}
          <Button asChild variant="outline">
            <Link to="/pets">{t('backToPets')}</Link>
          </Button>
        </div>
      </section>
    );
  }

  if (existingPet && !isPetOwner(existingPet, currentUser)) {
    return (
      <section className="space-y-4">
        <p>{t('form.notOwner')}</p>

        <Button asChild variant="outline">
          <Link to={`/pets/${existingPet._id}`} state={location.state}>
            {t('form.cancel')}
          </Link>
        </Button>
      </section>
    );
  }

  // A direct link or an old tab: adopted pets are read-only. Also shown after
  // a save refused with PET_ADOPTED, which refreshes the pet (see onError).
  if (existingPet && !isPetEditable(existingPet)) {
    return (
      <section className="space-y-4">
        <p role="alert">{t('adoptedReadOnly')}</p>

        <Button asChild variant="outline">
          <Link to={`/pets/${existingPet._id}`} state={location.state}>
            {t('backToPet')}
          </Link>
        </Button>
      </section>
    );
  }

  const compatibilityOptions = PET_COMPATIBILITY_VALUES.map((value) => (
    <option key={value} value={value}>
      {t(`form.compatibilityOptions.${value}`)}
    </option>
  ));

  return (
    <section className="mx-auto w-full max-w-2xl space-y-8">
      <PageHeader
        title={isEditing ? t('form.editTitle') : t('form.title')}
        description={t('form.subtitle')}
      />

      <form
        ref={validation.formRef}
        onSubmit={handleSubmit}
        noValidate
        className="space-y-8"
      >
        <RequiredFieldsNote />

        <fieldset className="rounded-lg border bg-card p-6 shadow-card">
          <legend className={legendClassName}>
            {t('form.sections.basics')}
          </legend>

          <div className="clear-both space-y-6">
            <div className="space-y-2">
              <Label htmlFor="name" required>
                {t('form.fields.name')}
              </Label>
              <Input
                {...controlProps('name')}
                onChange={(event) => updateField('name', event.target.value)}
                maxLength={PET_NAME_MAX_LENGTH}
                required
                placeholder={t('form.placeholders.name')}
              />
              <FieldError id="name-error" message={getFieldError('name')} />
            </div>

            <div className="space-y-2">
              <Label htmlFor="location" required>
                {t('form.fields.location')}
              </Label>
              <NativeSelect
                {...controlProps('location', 'location-hint')}
                required
                onChange={(event) =>
                  updateField('location', event.target.value)
                }
                containerClassName="sm:max-w-xs"
              >
                <option value="" disabled>
                  {t('form.placeholders.location')}
                </option>
                {locationOptions.map(({ value, label }) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </NativeSelect>
              <p id="location-hint" className="text-sm text-muted-foreground">
                {t('form.hints.location')}
              </p>
              <FieldError
                id="location-error"
                message={getFieldError('location')}
              />
            </div>

            <div className="grid gap-6 sm:grid-cols-3">
              <div className="space-y-2">
                <Label htmlFor="species" required>
                  {t('form.fields.species')}
                </Label>
                <NativeSelect
                  {...controlProps('species')}
                  required
                  onChange={(event) =>
                    updateField('species', event.target.value)
                  }
                >
                  {PET_SPECIES.map((species) => (
                    <option key={species} value={species}>
                      {t(`species.${species}`)}
                    </option>
                  ))}
                </NativeSelect>
              </div>

              <div className="space-y-2">
                <Label htmlFor="sex">{t('form.fields.sex')}</Label>
                <NativeSelect
                  {...controlProps('sex')}
                  onChange={(event) => updateField('sex', event.target.value)}
                >
                  {PET_SEXES.map((sex) => (
                    <option key={sex} value={sex}>
                      {t(`sex.${sex}`)}
                    </option>
                  ))}
                </NativeSelect>
              </div>

              <div className="space-y-2">
                <Label htmlFor="age" required>
                  {t('form.fields.age')}
                </Label>
                <Input
                  {...controlProps('age')}
                  onChange={(event) => updateField('age', event.target.value)}
                  type="number"
                  min="0"
                  max={PET_AGE_MAX}
                  step="1"
                  required
                  placeholder={t('form.placeholders.age')}
                />
                <FieldError id="age-error" message={getFieldError('age')} />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="breed">{t('form.fields.breed')}</Label>
              <Input
                {...controlProps('breed', 'breed-hint')}
                onChange={(event) => updateField('breed', event.target.value)}
                maxLength={PET_BREED_MAX_LENGTH}
              />
              <p id="breed-hint" className="text-sm text-muted-foreground">
                {t('form.hints.breed')}
              </p>
              <FieldError id="breed-error" message={getFieldError('breed')} />
            </div>

            <div className="space-y-2">
              <Label htmlFor="description" required>
                {t('form.fields.description')}
              </Label>
              <Textarea
                {...controlProps('description')}
                onChange={(event) =>
                  updateField('description', event.target.value)
                }
                maxLength={PET_DESCRIPTION_MAX_LENGTH}
                rows={5}
                required
                placeholder={t('form.placeholders.description')}
              />
              <FieldError
                id="description-error"
                message={getFieldError('description')}
              />
            </div>
          </div>
        </fieldset>

        <fieldset
          aria-describedby="lifestyle-hint"
          className="rounded-lg border bg-card p-6 shadow-card"
        >
          <legend className={legendClassName}>
            {t('form.sections.lifestyle')}
          </legend>

          <div className="clear-both space-y-6">
            <p id="lifestyle-hint" className="text-sm text-muted-foreground">
              {t('form.hints.lifestyle')}
            </p>

            <fieldset className="space-y-3">
              <legend className="text-sm font-medium">
                {t('form.fields.goodWith')}
              </legend>
              <div className="grid gap-4 sm:grid-cols-3">
                {PET_COMPATIBILITY_TARGETS.map((target) => (
                  <div key={target} className="space-y-2">
                    <Label htmlFor={target} className="font-normal">
                      {t(`lifestyle.${target}`)}
                    </Label>
                    <NativeSelect
                      {...controlProps(target)}
                      onChange={(event) =>
                        updateField(target, event.target.value)
                      }
                    >
                      {compatibilityOptions}
                    </NativeSelect>
                  </div>
                ))}
              </div>
            </fieldset>

            <div className="space-y-2 sm:max-w-xs">
              <Label htmlFor="aloneTime">{t('form.fields.aloneTime')}</Label>
              <NativeSelect
                {...controlProps('aloneTime')}
                onChange={(event) =>
                  updateField('aloneTime', event.target.value)
                }
              >
                {PET_ALONE_TIME_VALUES.map((value) => (
                  <option key={value} value={value}>
                    {value === 'unknown'
                      ? t('form.compatibilityOptions.unknown')
                      : t(`aloneTime.${value}`)}
                  </option>
                ))}
              </NativeSelect>
            </div>
          </div>
        </fieldset>

        <PetImagesField
          existingImages={existingPet?.images ?? []}
          change={imageChange}
          onChange={(change) => {
            setImageChange(change);
            mutation.reset();
          }}
        />

        <FormApiError
          error={mutation.error}
          fallback={isEditing ? t('form.updateError') : t('form.submitError')}
        />

        <div className="flex flex-wrap gap-3">
          <Button type="submit" disabled={mutation.isPending}>
            {mutation.isPending
              ? t('form.submitting')
              : isEditing
                ? t('form.saveChanges')
                : t('form.submit')}
          </Button>

          <Button asChild variant="outline">
            <Link
              to={isEditing ? `/pets/${id}` : '/pets'}
              state={isEditing ? location.state : undefined}
            >
              {t('form.cancel')}
            </Link>
          </Button>
        </div>
      </form>
    </section>
  );
};

export { PetFormPage };
