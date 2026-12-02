import React from 'react';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** primary → tf-btn-primary · secondary/outline → tf-btn · danger → tf-btn-danger · ghost → tf-btn-quiet */
  variant?: 'primary' | 'secondary' | 'danger' | 'outline' | 'ghost' | 'quiet';
  size?: 'sm' | 'md' | 'lg';
  isLoading?: boolean;
}

const VARIANT: Record<NonNullable<ButtonProps['variant']>, string> = {
  primary: 'tf-btn tf-btn-primary',
  secondary: 'tf-btn',
  outline: 'tf-btn',
  danger: 'tf-btn tf-btn-danger',
  ghost: 'tf-btn tf-btn-quiet',
  quiet: 'tf-btn tf-btn-quiet',
};

const SIZE = { sm: 'tf-btn-sm', md: '', lg: 'tf-btn-lg' } as const;

/** Class string for a link styled as a button: `<Link className={buttonClass('primary')}>`. */
export function buttonClass(variant: ButtonProps['variant'] = 'primary', size: ButtonProps['size'] = 'md') {
  return `${VARIANT[variant]} ${SIZE[size]}`.trim();
}

export const Button: React.FC<ButtonProps> = ({
  children,
  variant = 'primary',
  size = 'md',
  isLoading = false,
  className = '',
  disabled,
  ...props
}) => (
  <button
    disabled={disabled || isLoading}
    aria-busy={isLoading || undefined}
    className={`${buttonClass(variant, size)} ${className}`}
    {...props}
  >
    {isLoading ? <span className="inline-block w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin" aria-hidden /> : null}
    {children}
  </button>
);
