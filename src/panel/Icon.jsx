const PATHS = {
  click: 'M3 2l4.2 11 1.7-4.4L13.300 7z',
  submit: 'M2.500 8l11-5-4 11-2-4.500zM7.500 9.500l6-6.500',
  type: 'M2 4.500h12v7H2zM4.500 7h.01M7 7h.01M9.500 7h.01M12 7h.01M5 9.500h6',
  scroll: 'M8 2v12M4.500 5L8 2l3.500 3M4.500 11L8 14l3.500-3',
  load: 'M13 8a5 5 0 1 1-1.700-3.700M13 2v3h-3',
  timeline: 'M4 2v12M4 4.500h9M4 8h6M4 11.500h8',
  requests: 'M2 4h12M2 8h12M2 12h12',
  speed: 'M2.500 12a6 6 0 1 1 11 0M8 10l2.800-3.600',
  graphs: 'M3 13V8M8 13V3M13 13V6',
  api: 'M5.500 4L2 8l3.500 4M10.500 4L14 8l-3.500 4',
  dashboard: 'M2.500 2.500h4.500v5H2.500zM9 2.500h4.500v3H9zM9 7.500h4.500v6H9zM2.500 9.500h4.500v4H2.500z',
  save: 'M8 2.500v7.500M5 7l3 3 3-3M3 13h10',
  trash: 'M3 4.500h10M6.500 4.500V3h3v1.500M4.500 4.500l.600 8.500h5.800l.600-8.500',
  assets: 'M2.500 3h11v10h-11zM2.500 11l3.500-3.500 3 3 1.500-1.500 3 3M10 6h.01',
  background: 'M8 4.500V8l2.500 1.500M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2',
  pin: 'M5.500 2h5M6.500 2v5L4 9.500h8L9.500 7V2M8 9.500V14',
  pause: 'M5.500 3.500v9M10.500 3.500v9',
  resume: 'M5 3l8 5-8 5z',
  commands: 'M2.500 4.500l3.500 3.500-3.500 3.500M8 11.500h5.500',
  settings: 'M2 4.500h6M12 4.500h2M2 11.500h2M8 11.500h6M10 2.700v3.600M6 9.700v3.600',
};
const KIND = { click: 'click', press: 'click', submit: 'submit', type: 'type', key: 'type', paste: 'type', change: 'type', drop: 'type', scroll: 'scroll', load: 'load', history: 'load', background: 'background', settings: 'settings', pin: 'pin', pause: 'pause', resume: 'resume', commands: 'commands', replay: 'submit' };

export const Icon = ({ kind }) => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={PATHS[KIND[kind] ?? (kind in PATHS ? kind : 'click')]} />
  </svg>
);
