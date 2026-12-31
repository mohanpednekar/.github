import copy,json,unittest
from pathlib import Path
source=Path(__file__).resolve().parents[2]/'.github/workflows/auto-merge-oidc.yml'
body=source.read_text().split("          python3 - <<'READ_PROBE_PYTHON'\n")[1].rsplit('          READ_PROBE_PYTHON',1)[0]
ns={'__name__':'embedded_probe'}
exec(compile('\n'.join(line[10:] for line in body.splitlines()),str(source),'exec'),ns,ns)
probe=ns['probe']; Invalid=ns['Invalid']
REPO='Mohan-Pednekar-Studio/puzzall'; SHA='a'*40; PR=212; RUN=456; WD=123
P='repos/'+REPO
def pr():
    return {'number':PR,'draft':True,'state':'open','head':{'sha':SHA,'ref':'claude/foo','repo':{'full_name':REPO}},'base':{'ref':'main','repo':{'full_name':REPO}},'changed_files':1}
def run():
    return {'id':RUN,'workflow_id':WD,'path':'.github/workflows/ci.yml','event':'pull_request','head_sha':SHA,'head_branch':'claude/foo',
            'repository':{'full_name':REPO},'head_repository':{'full_name':REPO},'pull_requests':[]}
def fixtures():
    p=pr();r=run()
    return {P:{'full_name':REPO,'default_branch':'main'},f'{P}/pulls/{PR}':p,
            f'{P}/pulls/{PR}/files?per_page=100':[[{'filename':'.github/workflows/ci.yml'}]],
            f'{P}/pulls/{PR}/reviews?per_page=100':[[]],
            f'{P}/actions/workflows/ci.yml':{'id':WD,'path':'.github/workflows/ci.yml'},
            f'{P}/actions/runs/{RUN}':r,
            f'{P}/actions/workflows/{WD}/runs?head_sha={SHA}&event=pull_request&per_page=100':[{'total_count':1,'workflow_runs':[r]}],
            f'{P}/commits/{SHA}/pulls?per_page=100':[[p]]}
def nodes(repo,n,connection,fields):
    assert repo==REPO and n==PR
    if connection=='comments':
        return [{'author':{'__typename':'Bot','login':'chatgpt-codex-connector[bot]'},'editor':None,
                 'body':'<!-- codex-pull-request-review-summary -->\n<!-- codex-review-state:v1 '+json.dumps({'code_review':{'commit_sha':SHA,'status':'failed','has_unresolved_findings':True}})+' -->'}]
    if connection=='reviewThreads':return [{'isResolved':False,'comments':{'nodes':[{}]}}]
    raise AssertionError(connection)
def execute(f=None,**kw):
    f=fixtures() if f is None else f
    return probe(kw.get('repo',REPO),kw.get('pr',str(PR)),kw.get('sha',SHA),kw.get('run',str(RUN)),kw.get('execute','false'),lambda ep,paginate=False:f[ep],kw.get('nodes',nodes))
class Contract(unittest.TestCase):
    def test_ineligible_agent_draft_failed_review_and_unresolved_thread_still_readable_not_approved(self):
        result=execute()
        self.assertEqual(result['result'],'READ_COMPATIBILITY_ONLY_NO_MERGE_ELIGIBILITY_ASSESSMENT')
        self.assertEqual(result['ci_association'],'commit')
        self.assertEqual(result['exact_head_summary_count'],1)
        self.assertEqual(result['graphql_thread_count'],1)
        for prohibited in ('eligible','approved','mergeable','can_merge'):
            self.assertNotIn(prohibited,result)
    def test_execute_or_malformed_input_never_reads(self):
        for args in ({'execute':'true'},{'repo':'Mohan-Pednekar-Studio/other'},{'sha':'x'},{'pr':'0'},{'run':'1/merge'}):
            with self.assertRaises(Invalid):execute({},**args)
    def test_mismatches_and_incomplete_reads_fail(self):
        for f in (
            {**fixtures(),f'{P}/pulls/{PR}':dict(pr(),number=999)},
            {**fixtures(),f'{P}/pulls/{PR}/files?per_page=100':[[]]},
            {**fixtures(),f'{P}/actions/runs/{RUN}':dict(run(),head_branch='different')},
            {**fixtures(),f'{P}/commits/{SHA}/pulls?per_page=100':[[pr(),pr()]]},
            {**fixtures(),f'{P}/actions/runs/{RUN}':dict(run(),pull_requests=[{'number':999,'head':{'sha':SHA},'base':{'ref':'main'}}])},
        ):
            with self.assertRaises(Invalid):execute(f)
        with self.assertRaises(Invalid):execute(nodes=lambda *a:[])
    def test_matching_direct_provider_association(self):
        f=fixtures();f[f'{P}/actions/runs/{RUN}']=dict(run(),pull_requests=[{'number':PR,'head':{'sha':SHA},'base':{'ref':'main'}}])
        self.assertEqual(execute(f)['ci_association'],'run')
if __name__=='__main__':unittest.main()
