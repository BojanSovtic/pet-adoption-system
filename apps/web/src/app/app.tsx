import { RouterProvider } from 'react-router-dom';

import { AppToaster } from './app-toaster';
import { router } from './router';

const App = () => {
  return (
    <>
      <RouterProvider router={router} />
      <AppToaster />
    </>
  );
};

export { App };
