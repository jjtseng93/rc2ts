import {
    test_hash_bit_set,test_hash_bit_matrix,test_attribute_permutation,
    test_isize_compression,path_component_rebracketing,empty_path_rebracketing,
} from "../output/rustc_data_structures/src/stable_hash/tests";
import {
    Path,DenseBitSet,BitMatrix,StableHash,StableHasher,Hash128,DummyStableHashCtxt,
} from "../output/rustc_data_structures/src/stable_hash/tests.api";

test_hash_bit_set();
test_hash_bit_matrix();
test_attribute_permutation();
test_isize_compression();
path_component_rebracketing();
empty_path_rebracketing();

const set=DenseBitSet.new_empty(65),mat=BitMatrix.new(2,65);
set.words.set(1,1n);
mat.words.set(0,1n<<63n);
const cx=new DummyStableHashCtxt(),h=StableHasher.new();
StableHash.stable_hash(set,cx,h);
StableHash.stable_hash(mat,cx,h);
Path.new("/../🦀/資料/./").stable_hash(cx,h);
console.log(h.finish(Hash128).inner);
