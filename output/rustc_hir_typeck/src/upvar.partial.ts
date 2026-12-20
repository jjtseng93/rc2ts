import * as ty from "../../../src/captures";

export function init_capture_kind_for_place(place: ty.Place, capture_clause: ty.CaptureBy): ty.UpvarCapture {
    switch (capture_clause) {
        case ty.CaptureBy.Value:
            if (!place.deref_tys().any_is_ref()) return ty.UpvarCapture.ByValue;
            break;
        case ty.CaptureBy.Use:
            if (!place.deref_tys().any_is_ref()) return ty.UpvarCapture.ByUse;
            break;
    }
    return ty.UpvarCapture.ByRef(ty.BorrowKind.Immutable);
}

export function determine_capture_info(capture_info_a: ty.CaptureInfo, capture_info_b: ty.CaptureInfo): ty.CaptureInfo {
    switch (capture_info_a.capture_kind.partial_cmp(capture_info_b.capture_kind)) {
        case ty.Ordering.Equal:
            if (capture_info_a.capture_kind_expr_id != null || capture_info_b.capture_kind_expr_id == null) {
                return capture_info_a;
            }
            return capture_info_b;
        case ty.Ordering.Greater: return capture_info_a;
        case ty.Ordering.Less: return capture_info_b;
    }
    throw Error("Same capture can't be ByUse and ByValue at the same time");
}
