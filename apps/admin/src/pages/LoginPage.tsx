import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext.js';
import { ApiError } from '../lib/api.js';
import { Button, ErrorBox, Field, TextInput } from '../components/ui.js';

interface LoginForm {
  email: string;
  password: string;
}

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [serverError, setServerError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginForm>();

  const onSubmit = async (values: LoginForm) => {
    setServerError(null);
    try {
      await login(values.email, values.password);
      navigate('/');
    } catch (err) {
      setServerError(err instanceof ApiError ? err.message : 'No se pudo ingresar');
    }
  };

  return (
    <div className="mx-auto mt-16 max-w-sm rounded border bg-white p-6">
      <h1 className="text-xl font-bold">Ingresar al panel</h1>
      <form onSubmit={(event) => void handleSubmit(onSubmit)(event)} className="mt-4 space-y-4">
        <Field label="Correo" error={errors.email?.message}>
          <TextInput
            type="email"
            autoComplete="email"
            {...register('email', { required: 'El correo es obligatorio' })}
          />
        </Field>
        <Field label="Contraseña" error={errors.password?.message}>
          <TextInput
            type="password"
            autoComplete="current-password"
            {...register('password', { required: 'La contraseña es obligatoria' })}
          />
        </Field>
        {serverError && <ErrorBox message={serverError} />}
        <Button type="submit" disabled={isSubmitting} className="w-full">
          {isSubmitting ? 'Ingresando…' : 'Ingresar'}
        </Button>
      </form>
    </div>
  );
}
