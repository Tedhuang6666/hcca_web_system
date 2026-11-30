const RETURN_PATH = /^\/(?:projects|surveys|documents|shop|merchandise-submissions|admin)(?:\/[A-Za-z0-9_-]+)*$/;

/** 只接受單純的站內路徑；反斜線、//、查詢字串等可能被解析成外部網址的寫法一律回 null。 */
export function safeReturnPath(value: string | null | undefined): string | null {
  return value && RETURN_PATH.test(value) ? value : null;
}
