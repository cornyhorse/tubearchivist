import { ReactNode, useEffect, useRef, useState } from 'react';

/** long text cut to a few lines, with a button only when something is cut */
const ExpandableText = ({ children }: { children: ReactNode }) => {
  const [expanded, setExpanded] = useState(false);
  const [cut, setCut] = useState(false);
  const text = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = text.current;
    if (!element || expanded) return;
    const measure = () => setCut(element.scrollHeight > element.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [children, expanded]);

  return (
    <div className="ux-expandable">
      <div ref={text} className={expanded ? 'ux-prose' : 'ux-prose clamped'}>
        {children}
      </div>
      {(cut || expanded) && (
        <button
          type="button"
          className="ux-link-button"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? 'Show less' : 'Show more'}
        </button>
      )}
    </div>
  );
};

export default ExpandableText;
