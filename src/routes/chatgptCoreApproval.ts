import { apiLogger } from '@platform/logging/structuredLogging.js';
import { CORE_APPROVAL_PATH } from '@shared/chatgpt/coreMcpContract.js';
import type { OwnerApprovals } from '@services/ownerApprovals.js';
import { hasUnsafeBlockingConditions } from '@services/safety/runtimeState.js';
import { coreApprovals } from '../chatgpt/coreApprovals.js';
import {
  CORE_APPROVAL_PASSKEYS_SETTING, coreApprovalRelyingParty, readCoreAuthConfiguration, type CoreAuthConfiguration,
} from '../chatgpt/coreAuth.js';
import { createOwnerApprovalRouter, type OwnerApprovalSite } from './ownerApproval.js';

/** Where the owner approves the notes that frontends other than ChatGPT ask Core to save. */
export function createChatGptCoreApprovalRouter(options: {
  configuration?: CoreAuthConfiguration;
  approvals?: OwnerApprovals;
  isUnsafe?: typeof hasUnsafeBlockingConditions;
} = {}) {
  const configuration = options.configuration ?? readCoreAuthConfiguration();
  if (configuration.status === 'ready' && configuration.approvalPasskeysRejected) {
    apiLogger.warn('core.approval_passkeys.rejected', { setting: CORE_APPROVAL_PASSKEYS_SETTING });
  }
  const site: OwnerApprovalSite = configuration.status === 'ready' ? {
    status: 'ready',
    relyingParty: coreApprovalRelyingParty(configuration),
    credentials: configuration.approvalPasskeys ?? [],
    passkeySetting: CORE_APPROVAL_PASSKEYS_SETTING,
  } : { status: configuration.status === 'disabled' ? 'disabled' : 'unavailable' };
  return createOwnerApprovalRouter({
    path: CORE_APPROVAL_PATH,
    approvals: options.approvals ?? coreApprovals,
    site,
    isUnsafe: options.isUnsafe ?? hasUnsafeBlockingConditions,
  });
}
