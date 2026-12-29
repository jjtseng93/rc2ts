// Shared scalar input for borrowed ABI methods in the receiver probes.
import {Float_size,Size,type HasDataLayout,type Scalar} from "../output/rustc_abi/src/lib.receivers";
export function scalarSize(this:Scalar,cx:HasDataLayout):Size{
  const [kind,value]=this.primitive();
  switch(kind){
    case "Bool":return Size.from_bytes(1n);
    case "Int":return Size.from_bytes(1n<<BigInt(value));
    case "Float":return Float_size(value);
    case "Pointer":return cx.data_layout().pointer_size_in(value);
  }
}
