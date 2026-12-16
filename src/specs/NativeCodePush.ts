import { TurboModuleRegistry } from 'react-native';
import type { CodegenTypes, TurboModule } from 'react-native';

export type DownloadProgress = {
  receivedBytes: number;
  totalBytes: number;
};

export interface Spec extends TurboModule {
  downloadUpdate(updatePackage: CodegenTypes.UnsafeObject, notifyProgress: boolean): Promise<CodegenTypes.UnsafeObject>;
  getConfiguration(): Promise<CodegenTypes.UnsafeObject>;
  getUpdateMetadata(updateState: number): Promise<CodegenTypes.UnsafeObject | null>;
  getNewStatusReport(): Promise<CodegenTypes.UnsafeObject | null>;
  installUpdate(
    updatePackage: CodegenTypes.UnsafeObject,
    installMode: number,
    minimumBackgroundDuration: number,
  ): Promise<void>;
  isFailedUpdate(packageHash: string): Promise<boolean>;
  getLatestRollbackInfo(): Promise<CodegenTypes.UnsafeObject | null>;
  setLatestRollbackInfo(packageHash: string): Promise<void>;
  isFirstRun(packageHash: string): Promise<boolean>;
  notifyApplicationReady(): Promise<void>;
  allow(): void;
  disallow(): void;
  clearPendingRestart(): void;
  restartApp(onlyIfUpdateIsPending: boolean): void;
  recordStatusReported(statusReport: CodegenTypes.UnsafeObject): void;
  saveStatusReportForRetry(statusReport: CodegenTypes.UnsafeObject): void;
  clearUpdates(): void;

  readonly onDownloadProgress: CodegenTypes.EventEmitter<DownloadProgress>;
}

export function getNativeCodePushTurboModule(): Spec | null {
  return TurboModuleRegistry.get<Spec>('CodePush') ?? null;
}

export default getNativeCodePushTurboModule();
