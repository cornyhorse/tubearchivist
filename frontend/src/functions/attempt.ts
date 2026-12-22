import { useNoticeStore } from '../stores/NoticeStore';
import errorText from './errorText';

/** run an action of a small control that has no place for an error; if it fails, say why */
const attempt = async (action: () => Promise<unknown>): Promise<boolean> => {
  const { setNotice } = useNoticeStore.getState();
  try {
    await action();
    setNotice('');
    return true;
  } catch (error) {
    setNotice(`That didn’t work: ${errorText(error)}`);
    return false;
  }
};

export default attempt;
