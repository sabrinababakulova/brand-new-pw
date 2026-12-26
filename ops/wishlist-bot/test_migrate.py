import copy, importlib.util, unittest
from pathlib import Path
ROOT=Path(__file__).parent
spec=importlib.util.spec_from_file_location('wishlist_migrate',ROOT/'migrate.py');mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod)
class MigrationTests(unittest.TestCase):
 def base(self):
  nodes=[{'name':'Build Telegram Context','id':'context','type':'n8n-nodes-base.code'},{'name':'Has Photo?','id':'photos','type':'n8n-nodes-base.if'},{'name':'Remember Browka Reply','id':'remember','type':'n8n-nodes-base.code'},{'name':'Download Telegram Photo','id':'down','type':'n8n-nodes-base.telegram','parameters':{'resource':'file','download':True},'credentials':{'telegramApi':{'id':'existing','name':'Existing'}}}]
  return nodes,{'Build Telegram Context':{'main':[[{'node':'Has Photo?','type':'main','index':0}]]}}
 def test_preserves_original_nodes_and_noncandidate_branch(self):
  nodes,connections=self.base();original=copy.deepcopy(nodes);n,c=mod.transform(nodes,connections,'new-header-credential')
  self.assertEqual(nodes,original)
  for node in original:self.assertIn(node,n)
  self.assertEqual(c['Is Wishlist Message?']['main'][1],connections['Build Telegram Context']['main'][0])
  http=next(x for x in n if x['name']=='Publish Telegram Wish')
  self.assertEqual(http['parameters']['url'],'http://127.0.0.1:3086/internal/telegram')
  self.assertEqual(http['credentials']['httpHeaderAuth']['id'],'new-header-credential')
  self.assertEqual(next(x for x in n if x['name']=='Wishlist Download Photo')['credentials'],original[3]['credentials'])
  self.assertEqual(c['Confirm Wishlist Result']['main'][0][0]['node'],'Remember Browka Reply')
  reply=next(x for x in n if x['name']=='Confirm Wishlist Result')['parameters']['text']
  self.assertIn('resend',reply)
  self.assertNotIn('already saved',reply)
  self.assertNotIn('secret',str(n).lower())
 def test_refuses_rerun_or_unexpected_graph(self):
  n,c=self.base();nn,cc=mod.transform(n,c,'new')
  with self.assertRaises(RuntimeError):mod.transform(nn,cc,'new')
  c['Build Telegram Context']['main'][0].append({'node':'unrelated','type':'main','index':0})
  with self.assertRaises(RuntimeError):mod.transform(n,c,'new')
 def test_complete_readback_checks_graphs_pointers_and_sharing(self):
  import sqlite3,json
  c=sqlite3.connect(':memory:');c.row_factory=sqlite3.Row
  c.executescript('CREATE TABLE workflow_entity(id,nodes,connections,versionId,activeVersionId);CREATE TABLE workflow_history(versionId,nodes,connections);CREATE TABLE workflow_published_version(workflowId,publishedVersionId);CREATE TABLE credentials_entity(id,data);CREATE TABLE shared_credentials(credentialsId,projectId,role);')
  n,co=[{'name':'active'}],{'active':{}};dn,dc=[{'name':'draft'}],{'draft':{}};cred={'id':'credential','data':'encrypted'}
  c.execute('INSERT INTO workflow_entity VALUES(?,?,?,?,?)',(mod.WF,json.dumps(dn),json.dumps(dc),'draft-v','active-v'))
  for v,ns,cs in [('active-v',n,co),('draft-v',dn,dc)]:c.execute('INSERT INTO workflow_history VALUES(?,?,?)',(v,json.dumps(ns),json.dumps(cs)))
  c.execute('INSERT INTO workflow_published_version VALUES(?,?)',(mod.WF,'active-v'));c.execute('INSERT INTO credentials_entity VALUES(?,?)',('credential','encrypted'));c.execute('INSERT INTO shared_credentials VALUES(?,?,?)',('credential','project','credential:owner'))
  mod.verify_saved(c,cred,'project','active-v','draft-v',n,co,dn,dc)
  for table,column,bad in [('workflow_entity','connections','{}'),('workflow_history','connections','{}'),('workflow_published_version','publishedVersionId','wrong'),('credentials_entity','data','wrong'),('shared_credentials','role','wrong')]:
   c.execute('SAVEPOINT mutation');c.execute('UPDATE '+table+' SET '+column+'=?',(bad,))
   with self.assertRaises(RuntimeError):mod.verify_saved(c,cred,'project','active-v','draft-v',n,co,dn,dc)
   c.execute('ROLLBACK TO mutation');c.execute('RELEASE mutation')
if __name__=='__main__':unittest.main()
