export const demo = {
  id: 'aec358fd-30e3-43a6-b3f1-43cddd85860e',
  title: 'Very Similar Spacing-Effect Patterns in Very Different Learning/Practice Domains',
  url: 'https://doi.org/10.1371/journal.pone.0090656'
};

const design = {
  page: 3,
  quote: 'Participants were randomly assigned to one of these six conditions.',
  claim: '参与者随机分到六种复习间隔之一。',
  basis: 'reported'
};

const mainFinding = {
  page: 6,
  locator: '图 3',
  quote: 'best long-term retention is found with a spacing interval of 12 h.',
  claim: '在这项实验的分组中，标称间隔 12 小时的组长期保持表现最好。',
  basis: 'reported'
};

const followUp = {
  page: 4,
  quote: 'Only a small number of participants performed the last final test',
  claim: '参加约四周后终测的人数较少，解读该时间点的结果需要留意样本范围。',
  basis: 'reported'
};

export const demoGuide = {
  title: '隔多久复习一次，记得更牢？',
  purpose: 'Kornmeier 等人比较了六种练习间隔，观察德日词对记忆和视敏度训练能保持多久。读这篇论文时，可以先把组间的练习间隔与最终测试的等待时间分清。',
  conclusion: '在本实验的六个间隔里，标称 12 小时组的长期保持表现最好。论文的图 3 同时展示了词对记忆和视敏度两种任务的结果。',
  conclusionEvidence: [mainFinding],
  sections: [
    {
      id: 'study-design',
      title: '研究者改变了什么？',
      lens: 'experiments',
      paragraphs: ['作者把参与者随机分到六种练习间隔。练习结束后，研究者在约 1 天、7 天和 28 天后测量保持效果。读图时，要分清练习之间的间隔和最后一次练习到测试之间的时间。'],
      evidence: [design]
    },
    {
      id: 'reading-figure',
      title: '怎么读图 3？',
      lens: 'experiments',
      paragraphs: ['先在图 3(a) 看词对任务，再到图 3(b) 看视敏度任务。蓝线对应练习阶段，红线对应最终测试阶段。论文关心的是延迟测试的保持表现，所以核对结论时先看红线。'],
      evidence: [mainFinding]
    },
    {
      id: 'study-limits',
      title: '能直接拿 12 小时排复习表吗？',
      lens: 'critique',
      paragraphs: ['这个数值对应论文的分组标签。作者报告，该组实际间隔平均约 16 小时，个体之间也有差异。近四周后终测的参与者较少，应用到自己的课程时，还需要考虑任务内容和复习安排。'],
      evidence: [followUp],
      limitations: ['实验覆盖六个离散间隔，较优值附近的精确范围还有待测量。']
    }
  ],
  questions: ['如果把相同实验用于理解一门课程的概念，长期保持是否还会呈现类似的间隔效应？']
};
