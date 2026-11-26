"""CPU ownership propagation and evidence-path attribution."""
from math import prod

import networkx as nx
import numpy as np


def solve_propagation(matrix, *, has_cycle, demand=None):
    """Solve (I - M) E = D, retaining the system and determinant for path attribution."""
    identity = np.eye(len(matrix))
    system = identity - matrix
    det = np.linalg.det(system)
    if det <= 1e-6 or (has_cycle and max(abs(np.linalg.eigvals(matrix))) >= 1):
        raise ValueError("Ownership propagation is singular or non-convergent.")
    return system, det, np.linalg.solve(system, identity if demand is None else demand)


def solve(entities, edges, target, threshold):
    registry = {e["entity_id"]: e for e in entities}
    ids = list(registry)
    index = {key: i for i, key in enumerate(ids)}
    matrix = np.zeros((len(ids), len(ids)))
    graph = nx.DiGraph()
    graph.add_nodes_from(ids)
    breakdown = dict(has_cycle=False, cycle_entities=[], matrix_m_latex="E = D(I-M)^{-1}", inverse_entries=[])

    def blocked(reason):
        return [], {**breakdown, "explanation": reason}, reason

    if target not in registry or not edges:
        return blocked("No active, extracted ownership graph is available for this snapshot.")
    for edge in edges:
        a, b = edge["source_id"], edge["target_id"]
        pct = edge["pct"]
        if a not in index or b not in index or not 0 <= pct <= 100:
            return blocked("An active edge references an unknown entity or invalid percentage.")
        if pct:
            matrix[index[a], index[b]] += pct / 100
            graph.add_edge(a, b)
    cycle_nodes = set()
    cycle_edges = set()
    for component in nx.strongly_connected_components(graph):
        if len(component) == 1 and not graph.has_edge(next(iter(component)), next(iter(component))):
            continue
        component_graph = graph.subgraph(component)
        if next(nx.simple_cycles(component_graph), None):
            cycle_nodes.update(component)
            cycle_edges.update(component_graph.edges)
    cycles = [key for key in ids if key in cycle_nodes]
    breakdown.update(has_cycle=bool(cycles), cycle_entities=[registry[key]["name"] for key in cycles])
    for edge in edges:
        edge["is_cycle_edge"] = (edge["source_id"], edge["target_id"]) in cycle_edges
    try:
        system, det, inverse = solve_propagation(matrix, has_cycle=bool(cycles))
    except np.linalg.LinAlgError:
        return blocked("Ownership propagation failed the numerical stability check.")
    except ValueError as exc:
        return blocked(str(exc))
    breakdown["inverse_entries"] = [
        {"from": registry[a]["name"], "to": registry[b]["name"], "multiplier": round(inverse[index[a], index[b]].item(), 6)}
        for a in cycles for b in cycles if inverse[index[a], index[b]] > 1e-12
    ]
    breakdown["explanation"] = "Cycle-adjusted path sums use the Leontief inverse." if cycles else "Direct and indirect ownership are summed along active paths."
    results = []
    for key, entity in registry.items():
        individual = entity["kind"] == "natural_person"
        if key == target or (not individual and graph.in_degree(key)) or not nx.has_path(graph, key, target):
            continue
        source, end = index[key], index[target]
        direct = matrix[source, end] * 100
        total = (matrix[source] @ inverse[:, end]) * 100
        paths = []
        for vertices in nx.all_simple_paths(graph, key, target):
            weights = [matrix[index[a], index[b]] for a, b in zip(vertices, vertices[1:])]
            # The cofactor path expansion includes all walks formed by repeated
            # visits to cycle nodes, without enumerating an infinite path set.
            factor = 1.0
            via_cycle = bool(cycle_nodes.intersection(vertices))
            if via_cycle:
                remaining = [index[v] for v in ids if v not in vertices]
                factor = np.linalg.det(system[np.ix_(remaining, remaining)]) / det
            paths.append(dict(path_entity_ids=vertices, path_labels=[registry[v]["name"] for v in vertices],
                              edge_pcts=[round(w.item() * 100, 8) for w in weights],
                              effective_pct=round(float(100 * prod(weights) * factor), 8), via_cycle=via_cycle))
        result = dict(entity_id=key, name=entity["name"], kind=entity["kind"], direct_pct=round(direct.item(), 2),
                      indirect_pct=round(max(0.0, float(total-direct)), 2), total_effective_pct=round(total.item(), 2),
                      is_ubo=bool(individual and total >= threshold - 1e-10),
                      is_control_prong=bool(entity.get("is_control_prong")), paths=paths)
        if entity.get("control_role"):
            result["control_role"] = entity["control_role"]
        results.append(result)
    return sorted(results, key=lambda r: (-r["total_effective_pct"], r["entity_id"])), breakdown, None
