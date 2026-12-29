import unittest,importlib.util,copy
from pathlib import Path
ROOT=Path(__file__).parent
spec=importlib.util.spec_from_file_location('optional_update',ROOT/'update_optional.py');mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod)
class OptionalUpdateTests(unittest.TestCase):
 def test_updates_only_classifier_and_confirmation_parameters(self):
  nodes=[{'name':'Classify Wishlist Message','id':'classifier','parameters':{'jsCode':'old','mode':'runOnceForAllItems'}},{'name':'Confirm Wishlist Result','id':'confirm','parameters':{'text':'old','chatId':'keep'},'credentials':{'telegramApi':{'id':'existing'}}},{'name':'Telegram Trigger','id':'trigger','webhookId':'unchanged','parameters':{'updates':['message']}}]
  original=copy.deepcopy(nodes);updated=mod.transform(nodes)
  self.assertEqual(nodes,original)
  self.assertEqual(updated[2],original[2]);self.assertEqual(updated[1]['credentials'],original[1]['credentials']);self.assertEqual(updated[1]['parameters']['chatId'],'keep')
  self.assertIn('const hasText',updated[0]['parameters']['jsCode']);self.assertIn('Photos and shop links are optional',updated[1]['parameters']['text'])
  for i,node in enumerate(updated):
   before=copy.deepcopy(original[i]);after=copy.deepcopy(node)
   if i==0:before['parameters'].pop('jsCode');after['parameters'].pop('jsCode')
   if i==1:before['parameters'].pop('text');after['parameters'].pop('text')
   self.assertEqual(after,before)
 def test_refuses_missing_or_duplicated_target_nodes(self):
  for nodes in [[],[{'name':'Classify Wishlist Message'}],[{'name':'Classify Wishlist Message'},{'name':'Classify Wishlist Message'},{'name':'Confirm Wishlist Result'}]]:
   with self.assertRaises(RuntimeError):mod.transform(nodes)
if __name__=='__main__':unittest.main()
