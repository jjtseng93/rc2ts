import { PathSegment, Generics, GenericArgsInfo } from "../../../../src/generic-types";

export function check_generic_arg_count(seg: PathSegment, gen_params: Generics, has_self = false) {
    let gen_args = seg.args();
    let default_counts = gen_params.own_defaults();
    let param_counts = gen_params.own_counts();
    let synth_type_param_count = gen_params.synthetic;
    let arg_const_param_count = gen_params.own_arg_pos_consts().length;
    let named_type_param_count = param_counts.types - Number(has_self) - synth_type_param_count;
    let named_const_param_count = param_counts.consts - arg_const_param_count;
    let check_types_and_consts = (expected_min: number, expected_max: number, expected_max_with_synth: number, provided: number, params_offset: number, args_offset: number) => {
        if (expected_min <= provided && provided <= expected_max) return;
        let num_default_params = expected_max - expected_min;
        if (provided > expected_max) {
            let num_redundant_args = provided - expected_max;
            let synth_provided = provided <= expected_max_with_synth;
            throw GenericArgsInfo.ExcessTypesOrConsts({ num_redundant_args, num_default_params, args_offset, synth_provided });
        }
        let num_missing_args = expected_max - provided;
        throw GenericArgsInfo.MissingTypesOrConsts({ num_missing_args, num_default_params, args_offset });
    };
    let expected_min = seg.infer_args ? 0 :
        named_const_param_count + named_type_param_count - default_counts.types - default_counts.consts;
    let provided = gen_args.num_generic_params();
    return check_types_and_consts(
        expected_min,
        named_const_param_count + named_type_param_count,
        named_const_param_count + named_type_param_count + synth_type_param_count,
        provided,
        param_counts.lifetimes + Number(has_self),
        gen_args.num_lifetime_args(),
    );
}
