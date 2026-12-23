import React from 'react';
import type { StaticDocConfig } from '../docData';
import type { CommentItem } from '../types';
import { CommentsBox } from './CommentsBox';

export const HeroSection: React.FC<{ config: StaticDocConfig }> = ({ config }) => (
  <header className="hero">
    <div className="hero-meta">
      <span className="date-pill">{config.datePill}</span>
      <span className="meta-chip">{config.metaChip}</span>
    </div>
    <h1>{config.title}</h1>
    <div className="route" aria-label="이동 경로">
      {config.route.map((stop, i) => (
        <React.Fragment key={stop}>
          {i > 0 && (
            <span className="route-arrow" aria-hidden="true">
              →
            </span>
          )}
          <span className="route-stop">
            <span className={`route-dot${i === 0 ? ' muted' : ''}`} aria-hidden="true" />
            {stop}
          </span>
        </React.Fragment>
      ))}
    </div>
  </header>
);

export const OverviewSection: React.FC<{ config: StaticDocConfig }> = ({ config }) => (
  <section className="section" aria-labelledby="sec-overview">
    <div className="section-head">
      <h2 id="sec-overview">한눈에 보기</h2>
    </div>
    <div className="card">
      <ul className="overview-list">
        {config.overview.map((item) => (
          <li key={item.dayKey}>
            <span className="day-key">{item.dayKey}</span>
            <span>{item.text}</span>
          </li>
        ))}
      </ul>
      <div className="overview-callout">
        {config.overviewCallout.before}
        <strong>{config.overviewCallout.strong}</strong>
        {config.overviewCallout.after}
      </div>
    </div>
  </section>
);

export const WeatherSection: React.FC<{
  config: StaticDocConfig;
  comments: CommentItem[];
  onAddComment: (target: string, body: string) => Promise<boolean>;
  onDeleteComment: (id: number) => Promise<void>;
}> = ({ config, comments, onAddComment, onDeleteComment }) => (
  <section className="section" aria-labelledby="sec-weather">
    <div className="section-head">
      <h2 id="sec-weather">날씨</h2>
      <span className="section-badge">{config.weatherBadge}</span>
    </div>
    <div className="weather-grid">
      {config.weatherDays.map((w) => (
        <div key={w.date} className={`weather-card ${w.emptyText ? 'empty' : 'active'}`}>
          <div className="weather-date">{w.date}</div>
          {w.emptyText ? (
            <div className="weather-empty-text">{w.emptyText}</div>
          ) : (
            <>
              <div className="weather-temp">{w.temp}</div>
              <div className="weather-meta">{w.meta}</div>
            </>
          )}
        </div>
      ))}
    </div>
    <p className="note">{config.weatherNote}</p>
    <CommentsBox
      target="weather"
      comments={comments}
      onAdd={onAddComment}
      onDelete={onDeleteComment}
    />
  </section>
);

export const RefsSection: React.FC<{
  config: StaticDocConfig;
  comments: CommentItem[];
  onAddComment: (target: string, body: string) => Promise<boolean>;
  onDeleteComment: (id: number) => Promise<void>;
}> = ({ config, comments, onAddComment, onDeleteComment }) => (
  <section className="section" aria-labelledby="sec-refs">
    <div className="section-head">
      <h2 id="sec-refs">자료</h2>
      <span className="section-badge">{config.refsBadge}</span>
    </div>
    {config.refs.map((group) => (
      <div key={group.title} className="card ref-card">
        <h3>{group.title}</h3>
        <ul className="ref-links">
          {group.links.map((link) => (
            <li key={link.url}>
              <a href={link.url} target="_blank" rel="noopener noreferrer">
                {link.title}
              </a>
              {link.source && (
                <>
                  {' '}
                  <span className="ref-src">{link.source}</span>
                </>
              )}
            </li>
          ))}
        </ul>
      </div>
    ))}
    <CommentsBox
      target="refs"
      comments={comments}
      onAdd={onAddComment}
      onDelete={onDeleteComment}
    />
  </section>
);
