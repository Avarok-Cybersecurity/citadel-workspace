export interface TestCertificate { cert: string; key: string; authority: string; spki: string }
export function makeTestCertificate(dir: string, host: string): TestCertificate;
