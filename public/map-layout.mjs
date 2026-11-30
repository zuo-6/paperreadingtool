export function layoutMap(data, expanded = new Set()) {
  const width = 1120, gap = 88, rowHeight = 78, leafWidth = 255;
  const groups = data.groups.map((group, index) => {
    const papers = expanded.has(group.id) ? group.papers : group.papers.slice(0, 3);
    const remaining = group.papers.length - papers.length;
    return { ...group, side: index % 2 ? 'right' : 'left', shown: papers, remaining, height: (papers.length + (remaining ? 1 : 0)) * rowHeight + 26 };
  });
  const heightFor = side => groups.filter(g => g.side === side).reduce((n, g) => n + g.height + gap, 0) - gap;
  const height = Math.max(500, heightFor('left') + 80, heightFor('right') + 80);
  const nodes = [{ id: 'seed', kind: 'seed', x: 450, y: height / 2 - 55, width: 220, height: 110, title: data.seed.title }];
  const edges = [];
  for (const side of ['left', 'right']) {
    let top = (height - heightFor(side)) / 2;
    for (const group of groups.filter(g => g.side === side)) {
      const groupX = side === 'left' ? 300 : 710;
      const groupY = top + group.height / 2 - 18;
      const groupNode = { id: group.id, kind: 'group', x: groupX, y: groupY, width: 110, height: 36, title: group.title, relation: group.relation };
      nodes.push(groupNode);
      edges.push({ from: 'seed', to: group.id, relation: group.relation, side });
      const papers = [...group.shown.map(p => ({ ...p, kind: 'paper' })), ...(group.remaining ? [{ id: `more-${group.id}`, kind: 'more', title: `再展开 ${group.remaining} 篇`, groupId: group.id }] : [])];
      papers.forEach((paper, i) => {
        const node = { ...paper, x: side === 'left' ? 18 : 847, y: top + 13 + i * rowHeight, width: leafWidth, height: 66, relation: group.relation };
        nodes.push(node); edges.push({ from: group.id, to: node.id, relation: group.relation, side });
      });
      top += group.height + gap;
    }
  }
  return { width, height, nodes, edges };
}

export function edgePath(edge, nodes) {
  const from = nodes.find(n => n.id === edge.from), to = nodes.find(n => n.id === edge.to);
  const left = edge.side === 'left';
  const x1 = from.x + (left ? 0 : from.width), y1 = from.y + from.height / 2;
  const x2 = to.x + (left ? to.width : 0), y2 = to.y + to.height / 2;
  const mid = (x1 + x2) / 2;
  return `M${x1},${y1} C${mid},${y1} ${mid},${y2} ${x2},${y2}`;
}
