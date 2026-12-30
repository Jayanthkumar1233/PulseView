const PATHS = {
  click: 'M3 2l4.2 11 1.7-4.4L13.300 7z',
  submit: 'M2.500 8l11-5-4 11-2-4.500zM7.500 9.500l6-6.500',
  type: 'M2 4.500h12v7H2zM4.500 7h.01M7 7h.01M9.500 7h.01M12 7h.01M5 9.500h6',
  scroll: 'M8 2v12M4.500 5L8 2l3.500 3M4.500 11L8 14l3.500-3',
  load: 'M13 8a5 5 0 1 1-1.700-3.700M13 2v3h-3',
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
    <path d={PATHS[KIND[kind] ?? 'click']} />
  </svg>
);
