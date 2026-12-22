import { Fragment, useEffect, useRef, useState } from 'react';
import loadNotifications, {
  NotificationPages,
  NotificationResponseType,
} from '../api/loader/loadNotifications';
import stopTaskByName from '../api/actions/stopTaskByName';
import attempt from '../functions/attempt';

type NotificationsProps = {
  pageName: NotificationPages;
  includeReindex?: boolean;
  update?: boolean;
  /** called with false now and then while something runs, and with true when it's done */
  setShouldRefresh?: (isDone: boolean) => void;
};

const BUSY_POLL = 1000;
const IDLE_POLL = 15000;
const REFRESH_WHILE_BUSY = 10000;

const Notifications = ({
  pageName,
  includeReindex = false,
  update,
  setShouldRefresh,
}: NotificationsProps) => {
  const [notifications, setNotifications] = useState<NotificationResponseType>();

  const wasBusy = useRef(false);
  const lastRefresh = useRef(0);

  // the caller's callback changes every render; it must not restart the polling
  const onAnswer = useRef(setShouldRefresh);
  useEffect(() => {
    onAnswer.current = setShouldRefresh;
  });

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;

    // every second while something runs; when idle, slowly, so tasks started elsewhere show up too
    const poll = async () => {
      if (document.visibilityState === 'hidden') {
        timer = setTimeout(poll, BUSY_POLL);
        return;
      }
      let wait = IDLE_POLL;
      try {
        const { data = [] } = await loadNotifications(pageName, includeReindex);
        if (stopped) return;
        setNotifications(data);
        const busy = data.length > 0;
        if (busy) {
          wait = BUSY_POLL;
          if (Date.now() - lastRefresh.current >= REFRESH_WHILE_BUSY) {
            lastRefresh.current = Date.now();
            onAnswer.current?.(false);
          }
        } else if (wasBusy.current) {
          onAnswer.current?.(true);
        }
        wasBusy.current = busy;
      } catch (error) {
        console.error('could not load the notifications', error);
      }
      if (!stopped) timer = setTimeout(poll, wait);
    };

    // the caller just started something, which may be done before the first answer
    if (update) wasBusy.current = true;
    timer = setTimeout(poll, BUSY_POLL);

    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [pageName, update, includeReindex]);

  return (
    <>
      {notifications?.map(notification => (
        <div
          id={notification.id}
          className={`notification ${notification.level}`}
          key={notification.id}
          role="status"
        >
          <div className="notification-text">
            <h3>{notification.title}</h3>
            <p>
              {notification.messages.map?.(message => (
                <Fragment key={message}>
                  {message}
                  <br />
                </Fragment>
              )) || notification.messages}
            </p>
          </div>
          {notification['api_stop'] && notification.command !== 'STOP' && (
            <button
              type="button"
              title={`Stop ${notification.title}`}
              onClick={() => attempt(() => stopTaskByName(notification.id))}
            >
              Stop
            </button>
          )}
          <div
            className="notification-progress-bar"
            style={{ width: `${notification.progress * 100 || 0}%` }}
          ></div>
        </div>
      ))}
    </>
  );
};

export default Notifications;
