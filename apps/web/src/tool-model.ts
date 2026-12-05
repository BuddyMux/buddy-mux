import type { ModelOwnershipConflict } from '@buddymux/contracts';

export function ownershipConflictReason(reason: ModelOwnershipConflict['conflicts'][number]['reason']): string {
  if (reason === 'missing_owner') return '缺少 BuddyMux 归属标记，无法确认由当前实例管理';
  if (reason === 'different_owner') return '归属标记指向其他 BuddyMux 实例';
  return 'BuddyMux 归属标记格式异常，无法确认归属';
}

export function ownershipConflictGuidance(scope: ModelOwnershipConflict['scope'], clear: boolean): string[] {
  const backup = '先备份此工具的配置文件，再核对列出的冲突模型；不需要删除全部自定义模型，也不要手工补写归属标记。';
  if (scope === 'managed_history') return [backup,
    '这些模型曾由 BuddyMux 写入，但当前归属标记已变化；可能经过客户端编辑或来自其他安装，不能仅凭模型 ID 自动接管。',
    clear ? '要保留现有配置，可选择「仅停止管理」；要继续清理，请核对备份与条目来源，确认可删除后仅在工具中手动移除列表里的冲突模型，再重新预览清理。'
      : '要继续由当前 BuddyMux 管理，请确认后仅移除工具中对应的重复模型，再点击「预览并更新」；要保留原条目，可先选择「仅停止管理」，核对归属后再重新接入。'];
  return [backup,
    '要由 BuddyMux 管理：确认这些是可替换的重复条目后，仅在此工具中移除列表里的模型，再点击「预览并更新」。',
    '要保留原条目：在「配置与分配」切换为自选，取消分配对应模型后重新预览；BuddyMux 不会覆盖这些外部条目。'];
}

export type TargetTool = 'workbuddy' | 'codebuddy-cn';
export interface TargetSelection { mode: 'all' | 'selected'; routeIds: string[] }
export interface TargetModel { id: string; providerId: string }
export interface PublicTarget {
  id: string;
  name: string;
  tool: TargetTool;
  path: string;
  revision: number;
  selection: TargetSelection;
  receipt: { projectionHash: string; models: TargetModel[]; writtenAt: string; backupPath: string | null } | null;
  legacySyncedVersion: number | null;
  desiredModels: TargetModel[];
  needsUpdate: boolean;
  lastError: string | null;
  clientRefresh: 'unverified';
}
export interface TargetPreview {
  approvalId: string;
  targetId: string;
  path: string;
  added: string[];
  removed: string[];
  updated: string[];
  unchanged: string[];
  /** 待恢复托管标记的模型列表，必须明确确认。 */
  repaired: string[];
  changed: boolean;
  exists: boolean;
  empty: boolean;
  clear: boolean;
}
export interface TargetDraft { name: string; tool: TargetTool; path: string; selection: TargetSelection }
export interface RemovalImpact {
  targetId: string;
  name: string;
  tool: TargetTool;
  path: string;
  modelIds: string[] | null;
  count: number | null;
}

export const toolOptions = [
  { value: 'workbuddy', label: 'WorkBuddy' },
  { value: 'codebuddy-cn', label: 'CodeBuddy 国内版' },
] as const;

export function targetLabel(target: Pick<PublicTarget, 'name' | 'tool'>): string {
  return `${target.tool === 'workbuddy' ? 'WorkBuddy' : 'CodeBuddy 国内版'} · ${target.name}`;
}

export function targetDraft(target?: PublicTarget): TargetDraft {
  return {
    name: target?.name ?? '', tool: target?.tool ?? 'workbuddy', path: target?.path ?? '',
    selection: target ? { mode: target.selection.mode, routeIds: [...target.selection.routeIds] } : { mode: 'selected', routeIds: [] },
  };
}

export function serializeTargetDraft(draft: TargetDraft): TargetDraft {
  return {
    name: draft.name.trim(), tool: draft.tool, path: draft.path.trim(),
    selection: { mode: draft.selection.mode, routeIds: draft.selection.mode === 'all' ? [] : [...new Set(draft.selection.routeIds)] },
  };
}

export function assignedRoutes<T extends { id: string }>(routes: T[], selection: TargetSelection): T[] {
  const ids = new Set(selection.routeIds);
  return routes.filter(route => selection.mode === 'all' || ids.has(route.id));
}

export function desiredRoutes<T extends { id: string; providerId: string; enabled: boolean }>(routes: T[], providers: { id: string; enabled: boolean }[], selection: TargetSelection): T[] {
  const enabledProviders = new Set(providers.filter(provider => provider.enabled).map(provider => provider.id));
  return assignedRoutes(routes, selection).filter(route => route.enabled && enabledProviders.has(route.providerId));
}

export interface AssignmentBaseline { id: string; selected: boolean; revision: number; routeIds: string[]; mode: 'all' | 'selected' }
export function assignmentChanges(baseline: AssignmentBaseline[], selectedIds: string[], routeId: string) {
  return baseline.filter(target => target.mode === 'selected' && target.selected !== selectedIds.includes(target.id)).map(target => ({
    targetId: target.id, expectedRevision: target.revision,
    selected: selectedIds.includes(target.id),
    selection: { mode: 'selected' as const, routeIds: selectedIds.includes(target.id) ? [...target.routeIds, routeId] : target.routeIds.filter(id => id !== routeId) },
  }));
}

export function removalImpacts(targets: PublicTarget[], disabledProviderIds: string[] = []): RemovalImpact[] {
  const disabled = new Set(disabledProviderIds);
  return targets.flatMap((target): RemovalImpact[] => {
    const summary = { targetId: target.id, name: target.name, tool: target.tool, path: target.path };
    if (!target.receipt) {
      const mayBeAffected = target.legacySyncedVersion !== null || target.desiredModels.some(model => disabled.has(model.providerId));
      return mayBeAffected ? [{ ...summary, modelIds: null, count: null }] : [];
    }
    const desired = new Set(target.desiredModels.filter(model => !disabled.has(model.providerId)).map(model => model.id));
    const modelIds = [...new Set(target.receipt.models.filter(model => !desired.has(model.id)).map(model => model.id))];
    return modelIds.length ? [{ ...summary, modelIds, count: modelIds.length }] : [];
  });
}
