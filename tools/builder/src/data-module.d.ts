/** The module import-outside.ts writes in its import. */
declare module "data:*" {
  export const load: (file: string) => Promise<unknown>;
}
