import formatDate from '../functions/formatDates';
import { useState } from 'react';
import Linkify from './Linkify';
import formatNumbers from '../functions/formatNumbers';

export type CommentsType = {
  comment_id: string;
  comment_text: string;
  /** seconds; missing on some comments */
  comment_timestamp: number | null;
  comment_time_text: string;
  comment_likecount: number;
  comment_is_favorited: boolean;
  comment_author: string;
  comment_author_id: string;
  comment_author_thumbnail: string;
  comment_author_is_uploader: boolean;
  comment_parent: string;
  comment_replies: CommentsType[];
};

type CommentBoxProps = {
  comment: CommentsType;
  showThread?: boolean;
  onTimestampClick?: (seconds: number) => void;
};

const CommentBox = ({ comment, showThread = false, onTimestampClick }: CommentBoxProps) => {
  const [showSubComments, setShowSubComments] = useState(showThread);

  const hasSubComments =
    comment.comment_replies !== undefined && comment.comment_replies.length > 0;

  const replies = comment.comment_replies?.length ?? 0;

  return (
    <article className="comment-box">
      <p className="video-facts">
        <strong className={comment.comment_author_is_uploader ? 'comment-uploader' : ''}>
          {comment.comment_author}
        </strong>
        {comment.comment_timestamp ? (
          <span>{formatDate(comment.comment_timestamp * 1000)}</span>
        ) : null}
        {comment.comment_likecount > 0 && (
          <span>{formatNumbers(comment.comment_likecount, { notation: 'compact' })} likes</span>
        )}
        {comment.comment_is_favorited && <span>liked by the channel</span>}
      </p>
      <p>
        <Linkify onTimestampClick={onTimestampClick}>{comment.comment_text}</Linkify>
      </p>

      {hasSubComments && (
        <>
          <button
            type="button"
            className="ux-link-button"
            aria-expanded={showSubComments}
            onClick={() => setShowSubComments(!showSubComments)}
          >
            {showSubComments ? 'Hide' : 'Show'} {replies} {replies === 1 ? 'reply' : 'replies'}
          </button>
          {showSubComments && (
            <div className="comments-replies">
              {comment.comment_replies.map(reply => (
                <CommentBox
                  key={reply.comment_id}
                  comment={reply}
                  onTimestampClick={onTimestampClick}
                  showThread
                />
              ))}
            </div>
          )}
        </>
      )}
    </article>
  );
};

export default CommentBox;
