declare module "adm-zip" {
  interface IZipEntry {
    entryName: string;
    isDirectory: boolean;
    getData(): Buffer;
  }

  class AdmZip {
    constructor(input?: string | Buffer);
    getEntries(): IZipEntry[];
  }

  export = AdmZip;
}
