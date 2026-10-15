import type {
  ButtonHTMLAttributes,
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
} from 'react';

export function Spinner({ label = 'Cargando…' }: { label?: string }) {
  return (
    <div role="status" aria-live="polite" className="flex items-center gap-2 text-slate-300">
      <span className="inline-block h-5 w-5 animate-spin rounded-full border-2 border-white/15 border-t-[var(--sv-cyan)]" />
      <span>{label}</span>
    </div>
  );
}

export function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div
      role="alert"
      className="rounded-[var(--sv-radius-md)] border border-red-400/30 bg-red-500/10 p-4 text-red-200"
    >
      <p>{message}</p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="mt-2 rounded-[var(--sv-radius-md)] border border-red-400/40 px-3 py-1 text-sm font-medium transition-colors duration-200 hover:bg-red-400/20"
        >
          Reintentar
        </button>
      )}
    </div>
  );
}

export function EmptyState({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="rounded-[var(--sv-radius-lg)] border border-dashed border-white/15 bg-white/[0.02] p-8 text-center text-slate-300">
      <p className="font-semibold text-white">{title}</p>
      {hint && <p className="mt-1 text-sm">{hint}</p>}
    </div>
  );
}

export function Badge({
  children,
  tone = 'slate',
}: {
  children: ReactNode;
  tone?: 'slate' | 'green' | 'amber' | 'red' | 'cyan';
}) {
  const tones: Record<string, string> = {
    slate: 'bg-white/10 text-slate-200',
    green: 'bg-emerald-400/15 text-emerald-300',
    amber: 'bg-amber-400/15 text-amber-300',
    red: 'bg-red-400/15 text-red-300',
    cyan: 'bg-[var(--sv-cyan)]/15 text-[var(--sv-cyan)]',
  };
  return (
    <span
      className={`inline-block rounded-[var(--sv-radius-pill)] px-2.5 py-0.5 text-xs font-semibold ${tones[tone]}`}
    >
      {children}
    </span>
  );
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'dark';
}

export function Button({ variant = 'primary', className = '', ...props }: ButtonProps) {
  const variants: Record<string, string> = {
    primary: 'sv-cta min-h-[44px] text-black',
    secondary:
      'border border-white/15 bg-white/[0.06] text-white hover:bg-white/[0.12] disabled:opacity-50',
    dark: 'bg-white/10 text-white border border-white/15 hover:bg-white/20 disabled:opacity-50',
  };
  return (
    <button
      type="button"
      className={`rounded-[var(--sv-radius-control)] px-4 py-2 text-sm transition-colors duration-200 focus:outline-2 focus:outline-offset-2 ${variants[variant]} ${className}`}
      {...props}
    />
  );
}

const inputClass =
  'w-full rounded-[var(--sv-radius-md)] border border-white/15 bg-white/[0.06] px-3 py-2 text-sm text-white placeholder:text-slate-500 transition-colors duration-200 focus:border-[var(--sv-cyan)] focus:outline-none';

export function TextInput(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={inputClass} {...props} />;
}

export function SelectInput(props: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className={inputClass} {...props} />;
}

export function Pagination({
  page,
  pageSize,
  total,
  onPage,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <nav aria-label="Paginación" className="flex items-center gap-3 text-sm">
      <Button variant="secondary" disabled={page <= 1} onClick={() => onPage(page - 1)}>
        Anterior
      </Button>
      <span aria-live="polite">
        Página {page} de {pages} ({total} productos)
      </span>
      <Button variant="secondary" disabled={page >= pages} onClick={() => onPage(page + 1)}>
        Siguiente
      </Button>
    </nav>
  );
}

export function SectionHeading({
  eyebrow,
  title,
  subtitle,
}: {
  eyebrow?: string;
  title: string;
  subtitle?: string;
}) {
  return (
    <div className="mb-5 max-w-2xl">
      {eyebrow && (
        <p className="text-xs font-bold uppercase tracking-[0.18em] text-[var(--sv-cyan)]">
          {eyebrow}
        </p>
      )}
      <h2 className="mt-1 text-2xl font-extrabold tracking-tight text-white md:text-3xl">
        {title}
      </h2>
      {subtitle && <p className="mt-1 text-[var(--sv-ink-inverse)]">{subtitle}</p>}
    </div>
  );
}
