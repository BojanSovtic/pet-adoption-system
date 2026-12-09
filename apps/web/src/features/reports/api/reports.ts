import type {
  CreatePetReportInput,
  CreateUserReportInput,
} from '@pet-adoption/models';

import { http } from '../../../lib/api-client';

/** Reports a member's profile to the administrators (201, no body). */
export const reportUser = async (
  userId: string,
  input: CreateUserReportInput,
): Promise<void> => {
  await http.post(`/users/${userId}/reports`, input);
};

/** Reports a pet listing to the administrators (201, no body). */
export const reportPet = async (
  petId: string,
  input: CreatePetReportInput,
): Promise<void> => {
  await http.post(`/pets/${petId}/reports`, input);
};
