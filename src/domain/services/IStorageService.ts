export interface IStorageService {
  readonly driverName: string;
  isAvailable(): Promise<boolean>;
}
