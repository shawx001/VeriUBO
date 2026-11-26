"""SDN ownership attribution under US Treasury OFAC FAQ 401."""
from datetime import date
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from typing import Literal

import networkx as nx
import numpy as np
from pydantic import BaseModel, Field

from ubo_verifier.graph_models import cutoff
from ubo_verifier.leontief import solve_propagation


class OfacContributor(BaseModel):
    subject_id: str
    entity_id: str
    name: str
    effective_pct: float = Field(description="Economic interest attributed to this confirmed entity, stopping at any closer confirmed owner.")


class OfacBlockedOwner(BaseModel):
    entity_id: str
    name: str
    ownership_pct: float
    basis: Literal["confirmed_match", "ownership_rule"]


class OfacAggregation(BaseModel):
    target_entity_id: str
    ownership_snapshot: str
    status: Literal["evaluated", "screening_required", "ownership_unavailable", "economic_unavailable"]
    threshold_pct: int = 50
    triggered: bool = Field(description="True if direct holders confirmed or blocked through the FAQ 401 ownership rule hold at least 50% of the target.")
    combined_effective_pct: float | None = Field(description="Combined Leontief economic interest of confirmed owners, counting overlapping stakes once.")
    blocked_ownership_pct: float | None = Field(description="Target equity held by confirmed or threshold-blocked direct owners, rounded to two decimals. The unrounded value determines triggered.")
    contributors: list[OfacContributor]
    blocked_owners: list[OfacBlockedOwner]


def empty(case, status):
    return {"target_entity_id": case["target_entity_id"], "ownership_snapshot": case["active_snapshot"],
            "status": status, "threshold_pct": 50, "triggered": False, "combined_effective_pct": None,
            "blocked_ownership_pct": None, "contributors": [], "blocked_owners": []}


def reported_pct(value):
    return float(Decimal(str(value)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


def ownership_graph(case, registry):
    """Snapshot-selected percentages use the verifier's common issued-equity denominator."""
    graph = nx.DiGraph()
    graph.add_nodes_from(registry)
    end = cutoff(case["active_snapshot"])
    seen = {}
    for edge in case["edges"]:
        if not edge["is_active"] or date.fromisoformat(edge["effective_date"]) > end:
            continue
        source, dest = edge["source_id"], edge["target_id"]
        pct = Decimal(str(edge["pct"]))
        if not pct.is_finite() or not 0 <= pct <= 100 or source not in registry or dest not in registry:
            raise ValueError("Invalid active equity record")
        if not pct:
            continue
        ident = edge["edge_id"]
        stake = (source, dest, pct)
        if ident in seen:
            if seen[ident] != stake:
                raise ValueError("Conflicting versions of one active equity record")
            continue
        seen[ident] = stake
        graph.add_edge(source, dest, pct=graph.get_edge_data(source, dest, {}).get("pct", 0) + pct)
        if edge["status"] not in {"verified", "active_zoom_resolved"}:
            graph.nodes[dest]["unverified"] = True
    target = case["target_entity_id"]
    graph = graph.subgraph(nx.ancestors(graph, target) | {target}).copy()
    if not graph.in_degree(target):
        raise ValueError("No target equity records")
    for owner in graph:
        if graph.nodes[owner].get("unverified") or graph.in_degree(owner, weight="pct") > 100:
            raise ValueError("Unverified ownership or ownership exceeding issued equity")
    return graph


def economic_interests(graph, target, confirmed):
    # Start at the closest listed owner on each upstream walk. Discarding edges
    # entering listed owners makes the sources disjoint even across tiers/cycles.
    flow = graph.copy()
    flow.remove_edges_from(list(flow.in_edges(confirmed)))
    downstream = set(confirmed)
    for key in confirmed:
        downstream.update(nx.descendants(flow, key))
    nodes = sorted((nx.ancestors(flow, target) | {target}) & downstream)
    if target not in nodes:
        return {}
    index = {key: idx for idx, key in enumerate(nodes)}
    propagation = nx.to_numpy_array(flow, nodelist=nodes, weight="pct") / 100
    unit = np.zeros(len(nodes))
    unit[index[target]] = 100
    _, _, values = solve_propagation(propagation, demand=unit,
                                     has_cycle=not nx.is_directed_acyclic_graph(flow.subgraph(nodes)))
    stakes = {key: float(values[index[key]]) for key in sorted(confirmed & set(nodes))}
    if not np.isfinite(values).all() or sum(stakes.values()) > 100 + 1e-7:
        raise ValueError("Unstable economic ownership calculation")
    return stakes


def evaluate(case, confirmed):
    """Compute economic exposure and the least set of legally blocked entities."""
    result = empty(case, "evaluated")
    target = case["target_entity_id"]
    registry = {row["entity_id"]: row for row in case["entities"]}
    confirmed = (set(confirmed) & registry.keys()) - {target}
    if not confirmed:
        return {**result, "blocked_ownership_pct": 0.0, "combined_effective_pct": 0.0}
    try:
        graph = ownership_graph(case, registry)
    except (InvalidOperation, KeyError, ValueError, nx.NetworkXError):
        return empty(case, "ownership_unavailable")

    # Add each newly blocked intermediary once. A target cannot supply evidence
    # for blocking itself, including by way of a circular ownership structure.
    blocked = confirmed.copy()
    def blocked_stake(entity):
        return sum(pct for source, _, pct in graph.in_edges(entity, data="pct") if source in blocked)

    while True:
        additions = {key for key in graph if key != target and key not in blocked
                     and registry[key]["kind"] != "natural_person" and blocked_stake(key) >= 50}
        if not additions:
            break
        blocked.update(additions)
    total = blocked_stake(target)
    owners = [{"entity_id": key, "name": registry[key]["name"], "ownership_pct": reported_pct(graph[key][target]["pct"]),
               "basis": "confirmed_match" if key in confirmed else "ownership_rule"}
              for key in sorted(blocked & set(graph.predecessors(target)))]
    result.update(triggered=total >= 50, blocked_ownership_pct=reported_pct(total), blocked_owners=owners)
    try:
        stakes = economic_interests(graph, target, confirmed & set(graph))
    except (ValueError, np.linalg.LinAlgError):
        return {**result, "status": "economic_unavailable"}
    contributors = [{"subject_id": "entity:" + key, "entity_id": key, "name": registry[key]["name"],
                     "effective_pct": reported_pct(pct)} for key, pct in stakes.items()]
    return {**result, "combined_effective_pct": reported_pct(sum(stakes.values())), "contributors": contributors}
