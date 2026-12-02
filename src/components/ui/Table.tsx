import React from 'react';

export interface TableProps extends React.TableHTMLAttributes<HTMLTableElement> {
  /** Tighter rows (7px instead of 10px). */
  dense?: boolean;
  wrapClassName?: string;
}

/**
 * `tf-table` in a horizontal-scroll wrapper. Mark numeric cells with `className="tf-num"`
 * (right-aligned mono, tabular) and a highlighted row with `data-highlight`.
 */
export const Table: React.FC<TableProps> = ({ dense, className = '', wrapClassName = '', children, ...rest }) => (
  <div className={`tf-table-wrap ${wrapClassName}`}>
    <table className={`tf-table ${dense ? 'tf-table-dense' : ''} ${className}`} {...rest}>
      {children}
    </table>
  </div>
);
