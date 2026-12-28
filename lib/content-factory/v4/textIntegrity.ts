/** Fail authoring on invalid UTF-8 or common UTF-8-as-Windows-1252 corruption.
 * This never silently repairs generated material or changes sealed packages. */
const corrupt = /\uFFFD|\u00e2(?:\u20ac|\u02c6|[\u0080-\u00bf])|\u00c3[\u0080-\u00bf\u2013\u2014\u0153\u0161]|\u00c2[\u0080-\u00bf]|\u00ef\u00bb\u00bf/u;
export function assertCleanInstructionText(value:unknown,path="$"): void {
  if(typeof value==="string") {
    if(corrupt.test(value)) throw Error(`factory_text_encoding_corrupt:${path}`);
    return;
  }
  if(Array.isArray(value)) value.forEach((item,index)=>assertCleanInstructionText(item,`${path}[${index}]`));
  else if(value&&typeof value==="object") for(const [key,item] of Object.entries(value)) {
    assertCleanInstructionText(key,`${path}.key`);
    assertCleanInstructionText(item,`${path}.${key}`);
  }
}
export function decodeFactoryUtf8(bytes:Uint8Array):string {
  let text:string;
  try { text=new TextDecoder("utf-8",{fatal:true}).decode(bytes); }
  catch { throw Error("factory_text_invalid_utf8"); }
  assertCleanInstructionText(text);
  return text.normalize("NFC");
}
/** Normalize authoring values before sealing, never already sealed package bytes. */
export function normalizeInstructionText<T>(value:T):T {
  assertCleanInstructionText(value);
  const visit=(item:unknown):unknown=>typeof item==="string"?item.normalize("NFC"):Array.isArray(item)?item.map(visit):item&&typeof item==="object"?Object.fromEntries(Object.entries(item).map(([key,entry])=>[key.normalize("NFC"),visit(entry)])):item;
  return visit(value) as T;
}
