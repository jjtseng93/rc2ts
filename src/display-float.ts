// Keep this helper self-contained. Single-file TS output embeds it only
// when Rust Display needs a different spelling from JS String(number).
export default function $displayFloat(value:number,single:boolean):string {
  if (Object.is(value,-0)) return "-0";
  if (value===Infinity) return "inf";
  if (value===-Infinity) return "-inf";
  if (Number.isNaN(value)) return "NaN";
  // Find the fewest significant digits which parse back to this f32.
  if (single) {
    for (let digits=1;digits<=9;digits++) {
      const candidate=Number(value.toPrecision(digits));
      if (Math.fround(candidate)===value) {
        value=candidate;
        break;
      }
    }
  }
  const text=String(value);
  const sep=text.indexOf("e");
  if (sep<0) return text;
  // Default Rust Display uses decimal notation even for extreme exponents.
  const sign=value<0?"-":"";
  const digits=text.slice(sign.length,sep).replace(".","");
  const point=Number(text.slice(sep+1))+1;
  return point<=0 ? sign+"0."+"0".repeat(-point)+digits :
    sign+digits+"0".repeat(point-digits.length);
}
