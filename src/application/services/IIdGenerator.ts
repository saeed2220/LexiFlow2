/**
 * Application-layer identifier generation boundary.
 * Concrete browser/UUID implementations belong to Infrastructure.
 */
export interface IIdGenerator {
  nextId(): string;
}
