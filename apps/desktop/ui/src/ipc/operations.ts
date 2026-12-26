import { invoke } from "@tauri-apps/api/core";
import type { OperationCancelResponse, OperationGetResponse } from "./types";
import {
  validGetRequest, validGetResponse, validCancelRequest, validCancelResponse,
} from "./operation-validators.mjs";
import { hasSafeJsonIntegers } from "../../../../../contracts/toolchain/validators/safe-integers.ts";

export interface OperationsAdapter {
  getOperation(operationId: string): Promise<OperationGetResponse>;
  cancelOperation(operationId: string): Promise<OperationCancelResponse>;
}

export type InvokeCommand = <T>(command: string, args: Record<string, unknown>) => Promise<T>;

export function createOperationsAdapter(invokeCommand: InvokeCommand): OperationsAdapter {
  return {
    async getOperation(operationId) {
      const request = { operationId };
      if (!validGetRequest(request)) throw new TypeError("Invalid operations.get request");
      const response = await invokeCommand<unknown>("operations.get", request);
      if (!hasSafeJsonIntegers(response) || !validGetResponse(response)) {
        throw new TypeError("Invalid operations.get response");
      }
      return response;
    },
    async cancelOperation(operationId) {
      const request = { operationId };
      if (!validCancelRequest(request)) throw new TypeError("Invalid operations.cancel request");
      const response = await invokeCommand<unknown>("operations.cancel", request);
      if (!hasSafeJsonIntegers(response) || !validCancelResponse(response)) {
        throw new TypeError("Invalid operations.cancel response");
      }
      return response;
    },
  };
}

export const operations = createOperationsAdapter(invoke);
export const getOperation = operations.getOperation;
export const cancelOperation = operations.cancelOperation;
