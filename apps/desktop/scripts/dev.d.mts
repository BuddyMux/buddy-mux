export interface DevelopmentEnvironmentOptions {
  platform?: string;
  workspaceRoot: string;
  environment: Record<string, string | undefined>;
  fileEnvironment?: Record<string, string>;
}

export function developmentEnvironment(options: DevelopmentEnvironmentOptions): Record<string, string> & { workbuddyModelsPath: string };
export function launchDev(args?: string[]): Promise<number>;
