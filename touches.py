"""Which touches each model has, and what each touch can do.

By product number, which the buds report themselves. The numbers after a touch are the actions it
takes; GESTURE_LABELS in state.js has their names. Buds can list a touch they don't have, so this
goes before what they say. Models that aren't here show what they list.
"""

ROWS = {
    "single:1,5,6,17,4,0 double:1,5,6,17,4,0 triple:1,5,6,17,4,0 hold:1,5,6,17,4,0": (
        "050C12 051412 051812 051C52 052052"
    ),
    "single:1 double:6 triple:5 hold:3": "051014",
    "double:1,3": "060410",
    "double:1,5,6,3": "060414 060814 068414 068814",
    "double:1,5,6,3,0 triple:3,0": "060C10",
    "triple:5,3 hold:8,0": "060C14",
    "double:1,5,6,11,12,4,0 triple:1,5,6,11,12,4,0 hold:1,5,6,11,12,4,0": (
        "061012 062812 064412 065052"
    ),
    "single:1,5,6,0 double:1,5,6,3,0 triple:1,5,6,3,0 hold:8,0 long:13,0": "061014",
    "double:1,5,6,0 triple:3,0 hold:8,0 long:13,0 slide:7,10,0": "061410",
    "single:1,0 double:1,5,6,3,0 triple:5,6,3,0 long:13,0": "061414 061814",
    "double:1,5,6,3,0 triple:17,3,0 hold:11,12,0": "061810 061C10",
    "double:1,6,4,0 triple:5,6,11,12,17,4,0 hold:8,0": (
        "061C12 063012 063C12 064012 065452 066452 066812 067052 067452 067852"
    ),
    "single:1,0 double:1,5,6,17,3,0 triple:5,6,17,3,0": "061C14",
    "single:1,0 double:1,5,6,0 triple:17,3,0 hold:8,0 slide:7,10,0": "062010 064010",
    "double:1,6,4,0 triple:5,6,11,12,13,17,4,0 hold:8,0": "062012 062412 063412 063812",
    "single:1,0 double:1,5,6,17,3,0 triple:5,6,17,3,0 hold:8,0": "062014 063014 063414",
    "single:1,0 double:1,5,6,0 triple:17,3,0 hold:11,12,0": "062410 062810",
    "single:1,0 double:1,5,6,17,3,0 triple:5,6,17,3,0 hold:8,0 long:13,0": "062414 062814",
    "single:1,0 double:1,5,6,17,3,0 triple:5,6,17,3,0 long:13,0": "062C14 064814 068010",
    "single:1,0 double:1,5,6,17,3,0 triple:5,6,17,3,0 hold:11,12,0": (
        "063010 064410 064810 064C10 065810 066C10 067010 067810 068410 068810"
    ),
    "double:1,5,6,0 triple:17,3,0 hold:11,12,0": "063410",
    "single:1,0 double:1,5,6,0 triple:17,3,0 hold:8,0 long:11,12,13,0": "063810 065010",
    "single:1,5,6,0 double:1,5,6,3,0 triple:1,5,6,3,0 hold:8,0 slide:7,10,0": "063C10",
    "single:1,0 double:1,5,6,17,3,0 triple:5,6,17,3,0 hold:8,0 slide:7,10,0": (
        "063C14 064014 065414 066414 066810 066814 067410 067414 067814 068C10 06BC10 "
        "06C010 06C410 06C810 06E810 06EC10"
    ),
    "single:1,0 double:1,5,6,17,3,0 triple:5,6,17,3,0 hold:8,0 long:11,12,0": (
        "064414 064C14 065014 065C10 066010 067014 067C10 069010 069C10 06A010 06D810 06F010"
    ),
    "double:1,6,4,0 triple:5,6,17,4,0 hold:8,0": "064C12 066C12",
    "double:1,5,6,11,12,4,0 triple:1,5,6,11,12,17,4,0 hold:8,0": "065852",
    "single:1,0 double:1,5,6,17,3,0 triple:5,6,17,3,0 long:11,12,0": (
        "065854 066054 069850 06A450 06A850 06AC50 06B050 06B450 06F450"
    ),
    "double:1,6,4,0 triple:5,6,11,12,17,4,0": "065C12 066012",
    "double:1,5,6,17,3,0 triple:5,6,11,12,17,3,0 hold:11,12,0": "065C14 06B810",
    "double:1,5,6,17,3,0 triple:5,6,11,12,17,3,0 slide:7,0": "06E010 06E410",
}


def _read(row: str) -> dict[str, list[int]]:
    touches = (part.split(":") for part in row.split())
    return {touch: [int(action) for action in actions.split(",")] for touch, actions in touches}


BY_PRODUCT = {product: _read(row) for row, products in ROWS.items() for product in products.split()}
