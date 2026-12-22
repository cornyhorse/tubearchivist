import { Fragment, useEffect, useRef, useState } from 'react';
import loadNotifications, {
  NotificationPages,
  NotificationResponseType,
} from '../api/loader/loadNotifications';
import stopTaskByName from '../api/actions/stopTaskByName';
import { ApiResponseType } from '../functions/APIClient';

type NotificationsProps = {
  pageName: NotificationPages;
  includeReindex?: boolean;
  update?: boolean;
  setShouldRefresh?: (isDone: boolean) => void;
};

const BUSY_POLL = 1000;
const IDLE_POLL = 15000;

const Notifications = ({
  pageName,
  includeReindex = false,
  update,
  setShouldRefresh,
}: NotificationsProps) => {
  const [notificationResponse, setNotificationResponse] =
    useState<ApiResponseType<NotificationResponseType>>();

  const wasBusy = useRef(true);

  const { data: notificationResponseData } = notificationResponse ?? {};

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
      let idle = true;
      try {
        const notifications = await loadNotifications(pageName, includeReindex);
        if (stopped) return;
        idle = notifications.data?.length === 0;
        setNotificationResponse(notifications);
        if (idle) {
          if (wasBusy.current) onAnswer.current?.(true);
        } else {
          onAnswer.current?.(false);
        }
        wasBusy.current = !idle;
      } catch (error) {
        console.error('could not load the notifications', error);
      }
      if (!stopped) timer = setTimeout(poll, idle ? IDLE_POLL : BUSY_POLL);
    };

    wasBusy.current = true;
    timer = setTimeout(poll, BUSY_POLL);

    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [pageName, update, includeReindex]);

  return (
    <>
      {notificationResponseData?.map(notification => (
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
              onClick={async () => {
                await stopTaskByName(notification.id);
              }}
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
