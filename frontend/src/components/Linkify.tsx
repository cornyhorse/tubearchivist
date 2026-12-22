import { Fragment } from 'react';
import linkifyText from '../functions/linkifyText';

type LinkifyProps = {
  children: string;
  onTimestampClick?: (seconds: number) => void;
};

/** plain text from YouTube with its links, timestamps and line breaks; never read as HTML */
const Linkify = ({ children, onTimestampClick }: LinkifyProps) => (
  <span>
    {linkifyText(children).map((part, index) => {
      if (part.kind === 'link') {
        return (
          <a key={index} href={part.text} rel="noopener noreferrer" target="_blank">
            {part.text}
          </a>
        );
      }
      if (part.kind === 'timestamp' && onTimestampClick) {
        return (
          <button
            key={index}
            type="button"
            className="timestamp-link"
            onClick={() => onTimestampClick(part.seconds)}
          >
            {part.text}
          </button>
        );
      }
      return part.text.split('\n').map((line, row) => (
        <Fragment key={`${index}-${row}`}>
          {row > 0 && <br />}
          {line}
        </Fragment>
      ));
    })}
  </span>
);

export default Linkify;
