/**
 * Lightweight IoC Container supporting constructor injection & mock overrides for testing (Section 7.3).
 */
export class IoCContainer {
  private instances = new Map<string, unknown>();

  public register<T>(token: string, instance: T): void {
    this.instances.set(token, instance);
  }

  public resolve<T>(token: string): T {
    if (!this.instances.has(token)) {
      throw new Error(`IoC Container: No provider registered for token "${token}"`);
    }
    return this.instances.get(token) as T;
  }

  public has(token: string): boolean {
    return this.instances.has(token);
  }
}

export const container = new IoCContainer();
