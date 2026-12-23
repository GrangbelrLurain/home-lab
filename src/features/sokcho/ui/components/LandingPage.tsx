import React from 'react';
import { DOCS } from '../docData';

interface LandingPageProps {
  onNavigate: (path: string) => void;
}

export const LandingPage: React.FC<LandingPageProps> = ({ onNavigate }) => {
  return (
    <main>
      <h1>공유 문서</h1>
      <p className="lead">문서 선택</p>
      <ul className="doc-list">
        {DOCS.map((d) => (
          <li key={d.slug}>
            <a
              className="doc-link"
              href={`/${d.slug}/`}
              onClick={(e) => {
                if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                  e.preventDefault();
                  onNavigate(`/${d.slug}`);
                }
              }}
            >
              {d.date && <span className="doc-date">{d.date}</span>}
              <span className="doc-title">{d.title || d.slug}</span>
              <span className="doc-desc">{d.description}</span>
            </a>
          </li>
        ))}
      </ul>
    </main>
  );
};
