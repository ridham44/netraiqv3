import Icon, { type IconName } from "./Icon";

/** Page hero (same look as the dashboard): soft accent glow, optional eyebrow and icon, title + description on
    the left, actions on the right, and a row of status chips below. */
export default function PageHeader({ title, description, actions, meta, eyebrow, icon }: {
  title: string; description?: React.ReactNode; actions?: React.ReactNode; meta?: React.ReactNode;
  eyebrow?: React.ReactNode; icon?: IconName;
}) {
  return (
    <header className="fade-up-lg relative">
      <div className="relative flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
        <div className="flex min-w-0 max-w-3xl items-start gap-4">
          {icon && (
            <span className="mt-1 hidden h-11 w-11 shrink-0 place-items-center rounded-xl bg-brand-grad text-white shadow-brand sm:grid">
              <Icon name={icon} size={20} />
            </span>
          )}
          <div className="min-w-0">
            {eyebrow && <p className="text-xs font-bold tracking-[0.12em] text-accent uppercase">{eyebrow}</p>}
            <h1 className={`${eyebrow ? "mt-1" : ""} text-2xl font-bold leading-tight tracking-tight md:text-3xl`}>{title}</h1>
            {description && <p className="mt-1.5 text-sm leading-relaxed text-muted md:text-base">{description}</p>}
          </div>
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {meta && <div className="relative mt-5 flex flex-wrap items-center gap-2">{meta}</div>}
    </header>
  );
}
