// Rust can inspect the tag even when both payloads are immutable text.
// Use different factories for typed strings and byte vectors. A slice
// shares storage until ownership is requested.
type Tag="Borrowed"|"Owned";
class Text<K extends Tag>{
  constructor(readonly tag:K,readonly _0:string){}
  as_ref(){return this._0;}
  into_owned(){return this._0;}
  clone(){return this;}
  is_empty(){return this._0.length===0;}
  len(){return Buffer.byteLength(this._0);}
}
export const Cow={
  Borrowed(value:string){return new Text("Borrowed",value);},
  Owned(value:string){return new Text("Owned",value);},
};
class Bytes<K extends Tag,A extends readonly number[]>{
  private constructor(readonly tag:K,readonly _0:A,private readonly owned?:number[]){}
  static Borrowed(value:readonly number[]){return new Bytes("Borrowed",value);}
  static Owned(value:number[]){return new Bytes("Owned",value,value);}
  as_ref():readonly number[]{return this._0;}
  into_owned(){return this.owned??this._0.slice();}
  clone(){return this.owned?Bytes.Owned(this.owned.slice()):this;}
  is_empty(){return this._0.length===0;}
  len(){return this._0.length;}
}
export {Bytes as ByteCow};
export type Cow<B extends string|readonly number[]>=B extends string?
  Text<"Borrowed">|Text<"Owned">:Bytes<"Borrowed",readonly number[]>|Bytes<"Owned",number[]>;
