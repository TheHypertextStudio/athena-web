declare module 'virtual:marketing-env' {
  export interface MarketingSiteEnv {
    readonly product: 'athena' | 'docket';
    readonly mode: string;
    readonly isPublic: boolean;
    readonly isStaging: boolean;
    readonly isPreview: boolean;
    readonly siteUrl: string;
    readonly siblingUrl: string;
    readonly appUrl: string;
    readonly apiUrl: string;
    readonly docsUrl: string;
    readonly androidPlayStoreUrl: string;
    readonly athenaEnabled: boolean;
  }
  export const siteEnv: MarketingSiteEnv;
}
