// ODHT v2 for the UnHashFn, [u8;8] => [u8;4] configuration. The reference
// probe sequence uses 16-byte groups on every CPU. The mirrored prefix lets
// a group span the end of the table without changing the probe order.
const header=32,group=16,entry=12,empty=255,base=65535;
const load=Math.floor(87*base/100);
function capacity(count:number,factor:number){
  let slots=group;
  const minimum=Math.ceil(count*base/factor);
  while(slots<minimum)slots*=2;
  return slots;
}
function allocate(count:number,factor:number){
  const slots=capacity(count,factor);
  const b=new Uint8Array(header+slots*(entry+1)+group);
  const v=new DataView(b.buffer);
  b.set([79,68,72,84,1,8,4,header]);
  v.setBigUint64(16,BigInt(slots),true);
  v.setUint32(24,2);
  v.setUint16(28,factor,true);
  for(let i=header+slots*entry;i<b.length;i++)b[i]=empty;
  return b;
}

export class DiskTable {
  private view:DataView;
  private controls:number;
  private slots:number;
  private count:number;
  private factor:number;

  static empty(){return new DiskTable(allocate(12,load));}
  constructor(readonly bytes:Uint8Array){
    if(bytes.length<header)throw RangeError("missing ODHT header");
    const v=this.view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    if(v.getUint32(0)!==0x4f444854||v.getUint32(24)!==2||v.getUint32(4)!==0x01080420)
      throw Error("unexpected ODHT header or codec");
    const slots=this.slots=Number(v.getBigUint64(16,true));
    const count=this.count=Number(v.getBigUint64(8,true));
    const factor=this.factor=v.getUint16(28,true);
    if(slots<group||slots>0x40000000||!Number.isSafeInteger(slots)||(slots&(slots-1))!==0||
      bytes.length!==header+slots*(entry+1)+group||factor===0||count>Math.floor(slots*factor/65536))
      throw RangeError("invalid ODHT table size");
    this.controls=header+slots*entry;
    const controls=bytes;
    for(let i=0;i<group;i++){
      if(controls[this.controls+i]!==controls[this.controls+i+slots])throw Error("invalid ODHT mirror");
      if(i>=10)continue;
      const at=header+i*entry;
      if(controls[this.controls+i]&128){
        if(v.getBigUint64(at,true)!==0n||v.getUint32(at+8,true)!==0)throw Error("nonempty unused ODHT entry");
      }else if(controls[this.controls+i]!==v.getUint32(at+4,true)>>>25)throw Error("invalid ODHT control byte");
    }
  }

  // Search a full group for an existing entry before using an empty
  // slot. Return the complement of a free index for insertion.
  private locate(hash:number,key:bigint){
    const mask=this.slots-1,tag=hash>>>25;
    let start=hash&mask;
    for(let stride=group;stride<=this.slots;stride+=group){
      let first=-1;
      for(let i=0;i<group;i++){
        const ctrl=this.bytes[this.controls+start+i];
        if(ctrl===tag){
          const slot=(start+i)&mask;
          if(this.view.getBigUint64(header+entry*slot,true)===key)return slot;
        }else if((ctrl&128)&&first<0)first=(start+i)&mask;
      }
      if(first>=0)return ~first;
      start=(start+stride)&mask;
    }
    throw Error("ODHT table has no free slot");
  }
  get(hash:number,key:bigint){
    const i=this.locate(hash,key);
    return i<0?undefined:this.view.getUint32(header+i*entry+8,true);
  }
  insert(hash:number,key:bigint,value:number){
    const i=this.locate(hash,key);
    if(i>=0){
      const at=header+i*entry+8,old=this.view.getUint32(at,true);
      this.view.setUint32(at,value,true);
      return old;
    }
    const slot=~i,at=header+slot*entry;
    this.view.setBigUint64(at,key,true);
    this.view.setUint32(at+8,value,true);
    this.bytes[this.controls+slot]=hash>>>25;
    if(slot<group)this.bytes[this.controls+this.slots+slot]=hash>>>25;
    this.count++;
    this.view.setBigUint64(8,BigInt(this.count),true);
    return undefined;
  }
  growIfFull():DiskTable{
    if(this.count<Math.floor(this.slots*this.factor/65536))return this;
    const next=new DiskTable(allocate(this.count*2,this.factor));
    if(next.slots<=this.slots)throw Error("ODHT table failed to grow");
    for(let i=0;i<this.slots;i++){
      if(this.bytes[this.controls+i]&128)continue;
      const at=header+i*entry;
      next.insert(this.view.getUint32(at+4,true),this.view.getBigUint64(at,true),this.view.getUint32(at+8,true));
    }
    return next;
  }
}
