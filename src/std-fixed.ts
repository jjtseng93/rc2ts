// Shared by translated fmt::Display and command-line programs. Round
// before padding so a carry can change the width of the integer part.
export function $fixed(value:number,precision:number,width=0):string {
  return $decimal(value,precision).padStart(width);
}
function $decimal(value:number,precision:number):string {
  if(Number.isNaN(value))return "NaN";
  const sign=value<0||Object.is(value,-0)?"-":"",x=Math.abs(value);
  if(!Number.isFinite(x))return sign+"inf";
  if(x>=1e21)return sign+BigInt(x).toString()+(precision?"."+"0".repeat(precision):"");
  let digits=x.toFixed(precision);
  // toFixed rounds an exact tie upwards. Multiplying by 2^p is exact.
  // Since 5^p is 1 modulo 4, a remainder of 0.5 modulo 2 identifies
  // precisely the ties whose lower decimal neighbour is even.
  if((x*2**precision)%2===0.5)
    digits=digits.slice(0,-1)+String.fromCharCode(digits.charCodeAt(digits.length-1)-1);
  return sign+digits;
}
