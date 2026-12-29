import type { ReactNode } from 'react';

const Picture = ({ children }: { children: ReactNode }) => (
  <svg viewBox="0 0 64 56" className="picture" aria-hidden>
    {children}
  </svg>
);

export const FolderPicture = ({ full }: { full: boolean }) => (
  <Picture>
    <path d="M6 10a4 4 0 0 1 4-4h14l6 6h24a4 4 0 0 1 4 4v30a4 4 0 0 1-4 4H10a4 4 0 0 1-4-4Z" fill="var(--folder-back)" />
    {full && <path d="M12 15h40v14H12z" fill="#fff" />}
    <path className="lid" d="M6 23a3 3 0 0 1 3-3h46a3 3 0 0 1 3 3v23a4 4 0 0 1-4 4H10a4 4 0 0 1-4-4Z" fill="var(--folder)" />
  </Picture>
);

// What is printed on the page: a short word for scripts and other special files, lines for text.
export const FilePicture = ({ label, color }: { label?: string; color?: string }) => (
  <Picture>
    <path d="M14 6a3 3 0 0 1 3-3h21l12 12v35a3 3 0 0 1-3 3H17a3 3 0 0 1-3-3Z" fill="var(--sheet)" stroke="var(--sheet-line)" strokeWidth="1.5" />
    <path d="M38 3v9a3 3 0 0 0 3 3h9" fill="none" stroke="var(--sheet-line)" strokeWidth="1.5" />
    {label ? (
      <>
        <rect x="9" y="29" width="34" height="15" rx="2" fill={color} />
        <text x="26" y="40.3" textAnchor="middle" fontSize="11" fontWeight="700" fill="#fff">
          {label}
        </text>
      </>
    ) : (
      <path d="M21 24h22M21 31h22M21 38h14" stroke="var(--sheet-line)" strokeWidth="2.5" strokeLinecap="round" />
    )}
  </Picture>
);
