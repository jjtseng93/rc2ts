import "./wrapping-aot";
import {align_constants,wrapping_range_smallest_range_containing_size_mismatch,
  wrapping_range_smallest_range_containing,wrapping_range_contains_range} from "../output/rustc_abi/src/tests";
align_constants();
wrapping_range_smallest_range_containing_size_mismatch();
wrapping_range_smallest_range_containing();
wrapping_range_contains_range();
console.log("checked upstream integer range tests");
