import { useNoticeStore } from '../stores/NoticeStore';

/** why the last action failed, over the page so it's seen wherever the button was */
const Notice = () => {
  const { notice, setNotice } = useNoticeStore();
  if (!notice) return null;
  return (
    <p className="ux-toast ux-notice" role="alert">
      {notice}{' '}
      <button type="button" className="ux-link-button" onClick={() => setNotice('')}>
        Dismiss
      </button>
    </p>
  );
};

export default Notice;
