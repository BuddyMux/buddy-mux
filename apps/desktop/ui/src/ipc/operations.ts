import { invoke } from "@tauri-apps/api/core";
import type { OperationCancelResponse, OperationGetResponse } from "./types";

export interface OperationsAdapter {
  getOperation(operationId: string): Promise<OperationGetResponse>;
  cancelOperation(operationId: string): Promise<OperationCancelResponse>;
}

export type InvokeCommand = <T>(command: string, args: Record<string, unknown>) => Promise<T>;

export function createOperationsAdapter(invokeCommand: InvokeCommand): OperationsAdapter {
  return {
    getOperation(operationId) {
      return invokeCommand<OperationGetResponse>("operations.get", { operationId });
    },
    cancelOperation(operationId) {
      return invokeCommand<OperationCancelResponse>("operations.cancel", { operationId });
    },
  };
}

export const operations = createOperationsAdapter(invoke);
export const getOperation = operations.getOperation;
export const cancelOperation = operations.cancelOperation;
