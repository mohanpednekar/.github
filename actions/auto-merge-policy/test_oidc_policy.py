import copy,json,unittest
from pathlib import Path
source=Path(__file__).resolve().parents[2]/'.github/workflows/auto-merge-oidc.yml'
body=source.read_text().split("          python3 - <<'PYTHON'\n")[1].rsplit('          PYTHON',1)[0]
ns={'__name__':'embedded_policy'}
exec(compile('\n'.join(line[10:] for line in body.splitlines()),str(source),'exec'),ns,ns)
globals().update({key:value for key,value in ns.items() if not key.startswith('__')})
SHA='a'*40; REPO='Mohan-Pednekar-Studio/puzzall'
BOT={'__typename':'Bot','login':'chatgpt-codex-connector[bot]'}
def summary(**overrides):
    state={'commit_sha': SHA,'status':'completed','has_unresolved_findings':False}
    state.update(overrides)
    return {'author':BOT,'editor':None,'createdAt':'2026-12-31T00:00:00Z','body':'<!-- codex-pull-request-review-summary -->\n<!-- codex-review-state:v1 '+json.dumps({'code_review':state})+' -->'}
def pr():
    return {'number':1,'state':'open','draft':False,'user':{'login':'mohanpednekar','node_id':'U_owner'},'base':{'repo':{'full_name':REPO},'ref':'main','sha':'b'*40},'head':{'repo':{'full_name':REPO},'ref':'human/feature','sha':SHA},'auto_merge':None,'labels':[],'mergeable':True,'mergeable_state':'clean','changed_files':1}
def run():
    return {'id':1,'workflow_id':42,'path':'.github/workflows/ci.yml','event':'pull_request','head_sha':SHA,'head_branch':'human/feature','head_repository':{'full_name':REPO},'repository':{'full_name':REPO},'created_at':'2026-12-31T00:00:00Z','run_attempt':1,'status':'completed','conclusion':'success','pull_requests':[{'number':1,'head':{'sha':SHA},'base':{'ref':'main'}}]}
class Tests(unittest.TestCase):
    def test_good(self):
        verify_review([summary()],[],SHA)
        verify_pr(pr(),REPO,'main',{'mohanpednekar'},['hold'],[],owner_branches=['human/feature'])
        verify_files(pr(),[{'filename':'src/main.swift','status':'modified'}],[],['src/main.swift'])
        verify_runs([{'total_count':1,'workflow_runs':[run()]}],{'id':42,'path':'.github/workflows/ci.yml'},pr(),REPO)
    def test_review_decisions(self):
        change={'id':1,'state':'CHANGES_REQUESTED','user':{'login':'reviewer'}}
        comment=dict(change,id=2,state='COMMENTED')
        with self.assertRaises(Hold): verify_review_decisions([change,comment])
        verify_review_decisions([change,dict(change,id=3,state='APPROVED')])
        with self.assertRaises(Hold): verify_review_decisions([change,dict(change,id=3,state='APPROVED',user={'login':'different'})])
    def test_summary_failures(self):
        for bad in [summary(commit_sha='a'*7),summary(commit_sha='b'*40),summary(status='pending'),summary(has_unresolved_findings=True),summary(has_unresolved_findings=None),dict(summary(),editor={'__typename':'User','login':'owner'}),dict(summary(),author={'__typename':'User','login':'chatgpt-codex-connector[bot]'})]:
            with self.assertRaises(Hold): verify_review([bad],[],SHA)
    def test_thread_failures(self):
        for bad in [{'isResolved':False,'comments':{'nodes':[{'author':BOT}]}},{'isResolved':True,'comments':{'nodes':[{'author':BOT,'editor':{'__typename':'User','login':'owner'}}]}},{'isResolved':True,'comments':{'nodes':[]}}]:
            with self.assertRaises(Hold): verify_review([summary()],[bad],SHA)
    def test_pr_failures(self):
        for bad in [dict(pr(),draft=True),dict(pr(),auto_merge={}),dict(pr(),labels=[{'name':'HOLD'}]),dict(pr(),mergeable=None),dict(pr(),head={'repo':{'full_name':REPO},'sha':SHA,'ref':'claude/foo'}),dict(pr(),base={'repo':{'full_name':REPO},'ref':'develop'}),dict(pr(),head={'repo':{'full_name':'fork/puzzall'}})]:
            with self.assertRaises(Hold): verify_pr(bad,REPO,'main',{'mohanpednekar'},['hold'],[],owner_branches=['human/feature'])
        with self.assertRaises(Hold): verify_pr(pr(),REPO,'main',{'mohanpednekar'},['hold'],[],'b'*40,['human/feature'])
    def test_renamed_control_file(self):
        for bad in [[],[{'filename':'src/file','status':'renamed','previous_filename':'.github/workflows/ci.yml'}],[{'filename':'scripts/release.sh','status':'added'}]]:
            with self.assertRaises(Hold): verify_files(pr(),bad,[],['src/file','.github/workflows/ci.yml','scripts/release.sh'])
    def test_missing_provider_pr_association(self):
        wf={'id':42,'path':'.github/workflows/ci.yml'}
        no_pr=dict(run(),pull_requests=[])
        pages=[{'total_count':1,'workflow_runs':[no_pr]}]
        verify_runs(pages,wf,pr(),REPO,[pr()])
        for bad in [[],[dict(pr(),number=2)],[dict(pr(),head=dict(pr()['head'],ref='other'))],[pr(),pr()]]:
            with self.assertRaises(Hold): verify_runs(pages,wf,pr(),REPO,bad)
        with self.assertRaises(Hold): verify_runs([{'total_count':1,'workflow_runs':[dict(no_pr,head_branch='wrong')]}],wf,pr(),REPO,[pr()])
        with self.assertRaises(Hold): verify_runs([{'total_count':1,'workflow_runs':[dict(run(),pull_requests=[{'number':2,'head':{'sha':SHA},'base':{'ref':'main'}}])]}],wf,pr(),REPO,[pr()])
    def test_ci_failures(self):
        wf={'id':42,'path':'.github/workflows/ci.yml'}
        for bad in [dict(run(),event='push'),dict(run(),workflow_id=43),dict(run(),pull_requests=[]),dict(run(),conclusion='failure'),dict(run(),head_sha='b'*40)]:
            with self.assertRaises(Hold): verify_runs([{'total_count':1,'workflow_runs':[bad]}],wf,pr(),REPO)
        with self.assertRaises(Hold): verify_runs([{'total_count':2,'workflow_runs':[run()]}],wf,pr(),REPO)
        later=dict(run(),id=2,created_at='2026-12-31T01:00:00Z',status='in_progress',conclusion=None)
        with self.assertRaises(Hold): verify_runs([{'total_count':2,'workflow_runs':[run()]},{'total_count':2,'workflow_runs':[later]}],wf,pr(),REPO)

TRUSTED={'__typename':'Bot','login':'independent-review[bot]','id':'BOT_independent'}
OWNER={'__typename':'User','login':'mohanpednekar','id':'U_owner'}
def marker(verdict='APPROVE',sha=SHA,author=TRUSTED,**overrides):
    return dict({'id':'comment1','author':author,'editor':None,'lastEditedAt':None,'body':f'Independent assessment\n<!-- adversarial-review sha={sha} verdict={verdict} -->'},**overrides)
class IndependentTests(unittest.TestCase):
    def fence(self,comments,login=TRUSTED['login'],node_id=TRUSTED['id']):
        verify_independent_review(comments,SHA,pr()['user'],login,node_id)
    def test_valid_independent_and_stale_review(self):
        self.fence([summary(),marker(),marker('BLOCK','b'*40,OWNER),marker(author=OWNER)])
    def test_missing_and_spoofed_review(self):
        for bad in [[],[marker(author=OWNER)],[marker(author=dict(TRUSTED,id='BOT_other'))],[marker(author=dict(TRUSTED,login='other'))],[marker(author=BOT)],[marker(),marker(id='comment2')]]:
            with self.subTest(bad=bad),self.assertRaises(Hold): self.fence(bad)
    def test_unconfigured_and_nonindependent_identity(self):
        for login,node in [('', ''),('mohanpednekar','U_other'),('independent-review[bot]','U_owner'),('chatgpt-codex-connector[bot]','U_codex')]:
            with self.subTest(login=login),self.assertRaises(Hold): self.fence([marker()],login,node)
    def test_negative_current_head(self):
        for verdict in ['BLOCK','NEEDS_CHANGES']:
            for actor in [OWNER,TRUSTED]:
                with self.assertRaises(Hold): self.fence([marker(),marker(verdict,author=actor)])
    def test_ambiguous_edited_or_nonfinal(self):
        for bad in [
            marker(body=f'<!-- adversarial-review sha={SHA} verdict=INVALID -->'),
            marker(body='<!-- adversarial-review verdict=APPROVE -->'),
            marker(body=f'<!-- adversarial-review sha={SHA} verdict=APPROVE -->\n<!-- adversarial-review sha={SHA} verdict=BLOCK -->'),
            marker(editor=OWNER),marker(lastEditedAt='2027-01-01T00:00:00Z'),
            {k:v for k,v in marker().items() if k!='editor'},
            {k:v for k,v in marker().items() if k!='lastEditedAt'},
            marker(body=f'quote <!-- adversarial-review sha={SHA} verdict=APPROVE -->'),
            marker(body=f'<!-- adversarial-review sha={SHA} verdict=APPROVE -->\nquoted text')
        ]:
            with self.subTest(bad=bad),self.assertRaises(Hold): self.fence([bad])
        for body in [
            f'<!-- adversarial-review sha={"b"*40} verdict=INVALID -->',
            f'<!-- adversarial-review sha={"b"*40}garbage verdict=BLOCK -->',
            f'<!-- adversarial-review sha={"b"*40} sha={SHA[:10]} verdict=BLOCK -->',
            f'<!-- adversarial-review sha={"b"*40} sha={"b"*40} verdict=BLOCK -->',
            f'<!-- adversarial-review sha={"b"*40} verdict=BLOCK -->\n<!-- adversarial-review sha={SHA[:10]} verdict=BLOCK -->'
        ]:
            with self.subTest(body=body),self.assertRaises(Hold): self.fence([marker(),marker(body=body,author=OWNER)])
        self.fence([marker(),marker('BLOCK','b'*40,OWNER),marker('NEEDS_CHANGES','c'*40,OWNER)])
    def test_graphql_actor_fragments(self):
        # Assert the actual generated query; Actor is not Node, but User and Bot are.
        calls=[]
        def fake_api(endpoint,*args):
            calls.append((endpoint,args))
            return {'data':{'repository':{'pullRequest':{'comments':{'pageInfo':{'hasNextPage':False},'nodes':[marker()]}}}}}
        original=ns['api']
        try:
            ns['api']=fake_api
            self.assertEqual(independent_comments(REPO,1),[marker()])
        finally:
            ns['api']=original
        self.assertEqual(calls[0][0],'graphql')
        query=next(a[len('query='):] for a in calls[0][1] if a.startswith('query='))
        self.assertIn('author{__typename login ... on User{id} ... on Bot{id}}',query)
        self.assertIn('editor{__typename login}',query)
        self.assertNotIn('author{__typename id',query)
        self.assertIn('createdAt lastEditedAt body',query)
    def test_exact_owner_refs(self):
        for refs in [[],['human/*'],['human/other'],['human/feature','human/feature'],['source/feature'],['human/feature/'],['human/../feature']]:
            with self.subTest(refs=refs),self.assertRaises(Hold): verify_owner_branch('human/feature',refs)
        verify_owner_branch('human/feature',['human/feature'])
        with self.assertRaises(Hold): verify_owner_branch('source/feature',['human/feature'])
    def test_control_path_fence(self):
        for name in ['package.json','mobile/package.json','yarn.lock','ios/App.xcodeproj/project.pbxproj','ios/App.entitlements','ios/project.yml','fastlane/Fastfile','build.gradle','settings.gradle.kts','android/app/build.gradle','android/app/src/main/AndroidManifest.xml','android/gradlew','Gemfile.lock','release-features.json','solo-web/publish-production.sh','solo-web/build.sh','web/pack-wasm.mjs','web/build-offline-shell.mjs','ios/App/ci_scripts/prebuild','android/tools/build.py','android/gradle.properties','android/capacitor.settings.gradle','android/variables.gradle','src/AGENTS.md','src/CLAUDE.md','src/tools/a.py','src/scripts/build.mjs']:
            for files in [[{'filename':name,'status':'modified'}],[{'filename':'src/ordinary','status':'renamed','previous_filename':name}]]:
                with self.subTest(name=name),self.assertRaises(Hold): verify_files(pr(),files,[],[name,'src/ordinary'])

    def test_exact_source_allowlist(self):
        files=[{'filename':'src/main.swift','status':'modified'}]
        for paths in [[],['src/*.swift'],['src/other.swift'],['src/main.swift','src/main.swift'],['src/../main.swift'],['/src/main.swift']]:
            with self.subTest(paths=paths),self.assertRaises(Hold): verify_files(pr(),files,[],paths)
        verify_files(pr(),files,[],['src/main.swift'])
        renamed=[{'filename':'src/main.swift','status':'renamed','previous_filename':'src/previous.swift'}]
        with self.assertRaises(Hold): verify_files(pr(),renamed,[],['src/main.swift'])
        with self.assertRaises(Hold): verify_files(pr(),renamed,[],['src/previous.swift'])
        verify_files(pr(),renamed,[],['src/main.swift','src/previous.swift'])
        with self.assertRaises(Hold): verify_files(pr(),files,['src/main.swift'],['src/main.swift'])
    def test_provider_status_and_filename_validation(self):
        current='src/main.swift'; previous='src/previous.swift'; allowed=[current,previous,'src/other.swift']
        for status in ['added','removed','modified']:
            verify_files(pr(),[{'filename':current,'status':status}],[],allowed)
        for status in ['renamed','copied']:
            verify_files(pr(),[{'filename':current,'status':status,'previous_filename':previous}],[],allowed)
            for missing in [None,'','/src/previous.swift','src/../previous.swift','src//previous.swift',current,123]:
                with self.subTest(status=status,missing=missing),self.assertRaises(Hold):
                    verify_files(pr(),[{'filename':current,'status':status,'previous_filename':missing}],[],allowed)
            with self.assertRaises(Hold):
                verify_files(pr(),[{'filename':current,'status':status}],[],allowed)
            with self.assertRaises(Hold):
                verify_files(pr(),[{'filename':current,'status':status,'previous_filename':previous}],[],[current])
        for invalid in [None,{},'',123,'/src/main.swift','src/../main.swift','src//main.swift','src/*']:
            with self.subTest(invalid=invalid),self.assertRaises(Hold):
                verify_files(pr(),[{'filename':invalid,'status':'modified'}],[],allowed)
        for status in [None,'','future','changed','unchanged',123,{}]:
            with self.subTest(status=status),self.assertRaises(Hold):
                verify_files(pr(),[{'filename':current,'status':status}],[],allowed)
        for malformed in [None,{'filename':current},{'status':'modified'},{'filename':current,'status':'modified','previous_filename':None},
            {'filename':current,'status':'added','previous_filename':previous}]:
            with self.subTest(malformed=malformed),self.assertRaises(Hold):
                verify_files(pr(),[malformed],[],allowed)
        for malformed_count in [None,True,'1',0,2]:
            with self.subTest(malformed_count=malformed_count),self.assertRaises(Hold):
                verify_files(dict(pr(),changed_files=malformed_count),[{'filename':current,'status':'modified'}],[],allowed)
        for ambiguous in [
            [{'filename':current,'status':'modified'},{'filename':current,'status':'modified'}],
            [{'filename':current,'status':'renamed','previous_filename':previous},{'filename':previous,'status':'removed'}],
            [{'filename':current,'status':'copied','previous_filename':previous},{'filename':'src/other.swift','status':'copied','previous_filename':previous}]
        ]:
            with self.subTest(ambiguous=ambiguous),self.assertRaises(Hold):
                verify_files(dict(pr(),changed_files=2),ambiguous,[],allowed)
if __name__=='__main__': unittest.main()
