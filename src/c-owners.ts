import {Str} from "./c-bytes";

// The ABI adapter converts a null pointer to null. Neither this holder nor
// the caller assumes a JS number can represent an address on every target.
export class Pointer<T extends {}>{
  constructor(private ptr:T|null){}
  as_ref():T{
    if(this.ptr===null)throw ReferenceError("resource already released");
    return this.ptr;
  }
  // Invalidate first. A reentrant or failing destructor cannot free twice.
  take():T{
    const ptr=this.as_ref();
    this.ptr=null;
    return ptr;
  }
}

// Flat-map receives string fragments. A pointer + length argument has no
// trailing NUL and its length is measured in bytes.
export class Strings {
  constructor(private readonly values:Iterable<string>){}
  flat_map(map:(value:string)=>readonly string[]){
    return new Fragments(this.values,map);
  }
}
class Fragments {
  constructor(private values:Iterable<string>,private map:(value:string)=>readonly string[]){}
  collect(){
    let text="";
    for(const value of this.values)for(const part of this.map(value))text+=part;
    return new Str(text);
  }
}
