import { cleanup } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach } from 'vitest';

// Sin `globals: true`, la limpieza automática de RTL no se registra sola.
afterEach(() => {
  cleanup();
});
