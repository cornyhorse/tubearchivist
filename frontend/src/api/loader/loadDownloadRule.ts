import APIClient from '../../functions/APIClient';
import { RuleBody } from '../ux/client';

const loadDefaultDownloadRule = async () => {
  return APIClient<RuleBody | null>('/api/download/rule/');
};

export default loadDefaultDownloadRule;
