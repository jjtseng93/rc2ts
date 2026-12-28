// Immutable contiguous array views for repr(packed(1)) records with a
// leading u128 payload and a u8 tag. Both fields are read from the array's
// backing storage, including a 128-bit read at a non-zero unaligned offset.
const stride=17;
type Row=Record<string,bigint|number>;
const order=new ArrayBuffer(2);
new Uint16Array(order)[0]=1;
const little=new DataView(order).getUint8(0)===1;
class Packed<R extends Row>{
  declare private readonly record:R;
  constructor(private readonly view:DataView,readonly offset:number){}
  get data(){
    const lo=this.view.getBigUint64(this.offset+(little?0:8),little);
    const hi=this.view.getBigUint64(this.offset+(little?8:0),little);
    if(typeof lo!=="bigint"||typeof hi!=="bigint")throw TypeError("invalid packed integer");
    return lo|(hi<<64n);
  }
  get tag(){return this.view.getUint8(this.offset+16);}
}
export type packed<R extends Row>=Packed<R>;
export function packed<R extends Row>(rows:R[]){
  const data=new DataView(new ArrayBuffer(rows.length*stride));
  // The translator emits fresh record literals with both identifier keys
  // in declaration order, even when the Rust initializer orders them differently.
  const values=rows.map(Object.values<bigint|number>);
  const out:Packed<R>[]=[];
  for(let i=0;i<rows.length;i++){
    const [word,tag]=values[i];
    if(values[i].length!==2||typeof word!=="bigint"||word<0n||word>>128n||
      typeof tag!=="number"||!Number.isInteger(tag)||tag<0||tag>255)
      throw RangeError("expected u128 and u8");
    const start=i*stride;
    data.setBigUint64(start+(little?0:8),word,little);
    data.setBigUint64(start+(little?8:0),word>>64n,little);
    data.setUint8(start+16,tag);
    out.push(new Packed<R>(data,start));
  }
  return out;
}
