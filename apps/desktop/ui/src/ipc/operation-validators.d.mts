import type { OperationCancelResponse, OperationGetResponse } from "./types";

export function validGetRequest(value: unknown): boolean;
export function validCancelRequest(value: unknown): boolean;
export function validGetResponse(value: unknown): value is OperationGetResponse;
export function validCancelResponse(value: unknown): value is OperationCancelResponse;
