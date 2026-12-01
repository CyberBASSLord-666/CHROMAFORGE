"""The offline counterpart of the browser's source-frame native control scheduler."""

import math

QUANTUM = 128


def unit(value):
    return type(value) in (int, float) and math.isfinite(value) and 0 <= value <= 1


def validate_automation(value):
    if value is None:
        return {"origin": 0, "lanes": []}
    if (not isinstance(value, dict) or type(value.get("origin")) is not int
            or abs(value["origin"]) > 2 ** 53 - 1
            or not isinstance(value.get("lanes"), list) or len(value["lanes"]) > 32):
        raise ValueError("Invalid native automation clock or lanes.")
    seen, count = set(), 0
    for lane in value["lanes"]:
        if (not isinstance(lane, dict) or not isinstance(lane.get("parameter"), str)
                or not lane["parameter"] or len(lane["parameter"]) > 256 or lane["parameter"] in seen
                or not unit(lane.get("defaultValue")) or not isinstance(lane.get("points"), list)
                or not lane["points"]):
            raise ValueError("Invalid native automation parameter.")
        seen.add(lane["parameter"])
        previous = -2 ** 53
        for point in lane["points"]:
            if (not isinstance(point, dict) or type(point.get("frame")) is not int
                    or abs(point["frame"]) > 2 ** 53 - 1 or point["frame"] <= previous
                    or not unit(point.get("value")) or point.get("curve") not in ("hold", "linear")):
                raise ValueError("Invalid native automation point.")
            previous = point["frame"]
            count += 1
            if count > 4096:
                raise ValueError("Native automation supports up to 4,096 points per chain.")
    return value


def frame_value(lane, frame):
    points = lane["points"]
    if frame < points[0]["frame"]:
        return lane["defaultValue"]
    low, high = 0, len(points)
    while low + 1 < high:
        mid = (low + high) // 2
        if points[mid]["frame"] <= frame:
            low = mid
        else:
            high = mid
    left = points[low]
    if low + 1 == len(points) or left["curve"] == "hold":
        return left["value"]
    right = points[low + 1]
    return left["value"] + (right["value"] - left["value"]) * (frame - left["frame"]) / (right["frame"] - left["frame"])


def block_events(automation, start, frames):
    if not automation["lanes"]:
        return []
    end = start + frames
    edges = {start}
    first = automation["origin"] + math.ceil((start - automation["origin"]) / QUANTUM) * QUANTUM
    edges.update(range(first, end, QUANTUM))
    for lane in automation["lanes"]:
        edges.update(p["frame"] for p in lane["points"] if start < p["frame"] < end)
    def value(lane, frame):
        grid = automation["origin"] + math.floor((frame - automation["origin"]) / QUANTUM) * QUANTUM
        previous = max((p["frame"] for p in lane["points"] if p["frame"] <= frame), default=-math.inf)
        return frame_value(lane, max(grid, previous))
    return [{"offset": frame - start,
             "parameters": {lane["parameter"]: value(lane, frame) for lane in automation["lanes"]}}
            for frame in sorted(edges)]


def validate_events(events, frames, known):
    if not isinstance(events, list) or len(events) > 4096:
        raise ValueError("The native block contains too many parameter changes.")
    previous, count = -1, 0
    for event in events:
        if (not isinstance(event, dict) or type(event.get("offset")) is not int
                or not previous < event["offset"] < frames
                or not isinstance(event.get("parameters"), dict)):
            raise ValueError("Native control offsets must increase within their audio block.")
        previous = event["offset"]
        count += len(event["parameters"])
        if count > 16384 or any(key not in known or not unit(value) for key, value in event["parameters"].items()):
            raise ValueError("Invalid or excessive native parameter changes.")
    return events
