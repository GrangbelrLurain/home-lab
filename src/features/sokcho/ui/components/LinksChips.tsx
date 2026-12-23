import React from 'react';
import type { LinkItem } from '../types';
import { linkHost } from '../utils';

interface LinksChipsProps {
  links?: LinkItem[];
}

export const LinksChips: React.FC<LinksChipsProps> = ({ links }) => {
  if (!links || links.length === 0) return null;
  return (
    <span className="lv-links">
      {links.map((l) => (
        <a
          key={l.url}
          className="lv-link"
          href={l.url}
          target="_blank"
          rel="noopener noreferrer"
          title={l.url}
        >
          {l.title || linkHost(l.url)}
        </a>
      ))}
    </span>
  );
};
