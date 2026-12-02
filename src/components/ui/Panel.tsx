import React from 'react';

export interface PanelProps extends Omit<React.HTMLAttributes<HTMLElement>, 'title'> {
  /** Head title (left, ink). Omit for a headless panel. */
  title?: React.ReactNode;
  /** Head meta / actions (right, muted). */
  actions?: React.ReactNode;
  /** Left slab colour (e.g. a team primary). Sets the slab width to 4px. */
  slab?: string;
  /** Padding for the body (default true → 16px). Use false for tables and lists. */
  padded?: boolean;
  as?: 'section' | 'div' | 'article' | 'aside';
  bodyClassName?: string;
}

/** `tf-panel`: the replacement for cards. Flat surface, theme rule, optional caps head. */
export const Panel: React.FC<PanelProps> = ({
  title,
  actions,
  slab,
  padded = true,
  as: Tag = 'section',
  className = '',
  bodyClassName = '',
  style,
  children,
  ...rest
}) => {
  const slabStyle = slab ? ({ '--tf-slab': slab, '--tf-panel-slab': '4px' } as React.CSSProperties) : undefined;
  return (
    <Tag className={`tf-panel ${className}`} style={{ ...slabStyle, ...style }} {...rest}>
      {(title || actions) && (
        <header className="tf-panel-head">
          <span className="min-w-0 truncate">{title}</span>
          {actions && <span className="flex items-center gap-3 shrink-0">{actions}</span>}
        </header>
      )}
      <div className={`${padded ? 'p-4' : ''} ${bodyClassName}`}>{children}</div>
    </Tag>
  );
};
