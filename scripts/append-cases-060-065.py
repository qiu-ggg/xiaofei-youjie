#!/usr/bin/env python3
"""Append 6 new official cases (CASE-060..065) to the 消费有解 library.
All facts rewritten in own words, fully anonymized, official sources only.
Every source was re-fetched and verified 2026-11-26 before writing.
Run once from ~/workspace/xiaofei-youjie/improved/improved-source.

After running:
  1. add CASE_PRIMARY entries in kb/scripts/build_chunks.py
  2. python kb/scripts/build_chunks.py
  3. python kb/scripts/build_library.py
  4. update hardcoded "59 个" strings in src/ to 65
  5. npm run build && node scripts/eval-rag.mjs && node scripts/eval-agent-hab.mjs
"""
import json, io

BASE = "kb/data"
TODAY = "2026-11-26"

NEW_CASES = [
    {
        "id": "CASE-060",
        "title": "餐厅菜里吃出塑料袋异物，调解退还餐费并赔偿500元",
        "source_type": "人民调解",
        "source_org": "深圳市龙岗区龙城街道人民调解委员会",
        "source_url": "https://www.sohu.com/a/1095106141_121106875",
        "published_at": "2026-10-30",
        "region": "广东省深圳市",
        "scenario_tags": ["food_safety"],
        "facts": "消费者陈先生在龙岗区某餐厅用餐时，从一碟菜中吃出类似胶体塑料袋的异物。陈先生当场与店员沟通，对方仅表示可免除该菜品费用；陈先生要求与店长当面沟通，店员称店长正在赶来，但陈先生在店内苦等数小时始终未见店长。陈先生要求商家退还消费款50元并支付赔偿金500元，商家认为赔偿过高，仅同意免单。陈先生遂诉至龙岗区人民法院，法院将案件移交龙城街道人民调解委员会驻龙岗区人民法院立案庭人民调解工作室调解。",
        "dispute_focus": "菜品混入异物是否属于不符合食品安全标准的情形；消费者能否依据食品安全法第一百四十八条主张赔偿；商家仅同意免单能否代替赔偿",
        "outcome": "经调解，双方达成协议：商家当场退还陈先生餐费50元，并支付赔偿金500元；陈先生收到款项后向法院申请撤诉。",
        "compensation_range": "退还餐费50元并支付赔偿金500元",
        "legal_bases": [
            {"law": "中华人民共和国食品安全法", "article": "第一百四十八条"},
            {"law": "中华人民共和国消费者权益保护法", "article": "第十八条"},
        ],
        "consumer_tips": [
            "就餐发现异物先拍照留存，不要急于丢弃或吃完",
            "先要求商家书面说明，不要只接受口头免单",
            "可依据食品安全法第一百四十八条主张价款十倍赔偿，不足一千元按一千元计",
            "协商不成可向12315投诉或起诉，人民调解也是有效途径",
        ],
        "evidence_list": ["异物照片/视频", "就餐消费凭证", "与商家沟通记录", "调解协议书"],
        "privacy_level": "anonymized",
        "anonymization_notes": "当事人以陈先生指代，餐厅名称未公开",
        "is_synthetic": False,
        "quality_score": 4,
        "source_language": "zh",
        "collected_at": TODAY,
    },
    {
        "id": "CASE-061",
        "title": "快递酒类内件损毁只愿赔500元，邮政部门协调获赔4500元",
        "source_type": "行政调解",
        "source_org": "荆州市邮政管理局",
        "source_url": "http://www.cnhubei.com/content/2023-03/14/content_15573150.html",
        "published_at": "2023-03-14",
        "region": "湖北省荆州市",
        "scenario_tags": ["delivery_logistics"],
        "facts": "2022年9月16日，消费者反映寄出的快递内件（酒类）未按要求包装，泡膜损毁，造成损失1万余元。消费者向快递公司投诉，快递公司以快件未保价为由，称按面单契约条款只能赔偿500元。消费者对赔偿金额不满意，向荆州市邮政管理局投诉。该案入选荆州市消费者委员会2022年度消费维权十大典型案例。",
        "dispute_focus": "快递内件损毁后，未保价快件能否只按面单契约条款赔偿500元；快递公司未按要求包装是否存在过错",
        "outcome": "荆州市邮政管理局依据《快递暂行条例》第二十七条（未保价快件依照民事法律的有关规定确定赔偿责任）组织调解，最终双方自愿达成协议，由涉事快递公司向消费者赔偿4500元。",
        "compensation_range": "赔偿4500元",
        "legal_bases": [
            {"law": "中华人民共和国民法典", "article": "第八百三十二条"},
            {"law": "中华人民共和国民法典", "article": "第五百七十七条"},
        ],
        "consumer_tips": [
            "寄贵重物品尽量保价，并写明内件品名和价值",
            "寄件时拍照留存内件和包装状态",
            "收件先验货再签收，发现破损当场拍照并联系快递公司",
            "协商不成可向当地邮政管理部门投诉",
        ],
        "evidence_list": ["快递单号与面单", "内件购买凭证", "破损照片", "与快递公司沟通记录"],
        "privacy_level": "anonymized",
        "anonymization_notes": "当事人姓名未公开，快递公司名称已隐去",
        "is_synthetic": False,
        "quality_score": 4,
        "source_language": "zh",
        "collected_at": TODAY,
    },
    {
        "id": "CASE-062",
        "title": "提前两个月订好五一酒店，临行被告知无法入住，获赔1109元并免费入住",
        "source_type": "行政调解",
        "source_org": "贵州省市场监管局",
        "source_url": "https://news.cctv.com/2025/04/30/ARTI6awMAwfVVwM1o0k7w8fb250430.shtml",
        "published_at": "2025-04-30",
        "region": "贵州省贵阳市",
        "scenario_tags": ["travel_hotel"],
        "facts": "消费者小丁两个多月前通过去哪儿平台预订五一期间贵阳一家便捷酒店。临近入住前，酒店告知无法入住；此时该酒店房价已涨到500多元一晚，是原来价格的4倍。消费者向市场监管部门反映，贵州省市场监管局及时介入处理。",
        "dispute_focus": "酒店单方取消已确认订单、临时涨价是否构成违约；消费者能否要求按原价履约或获得差价赔偿",
        "outcome": "在市场监管部门介入下，平台退还订房费用，赔偿小丁1109元，并为其提供5月1日至4日标准大床房的免费入住。小丁对处理结果表示比较满意。",
        "compensation_range": "退还订房费用，赔偿1109元并提供5月1日至4日免费入住",
        "legal_bases": [
            {"law": "中华人民共和国民法典", "article": "第五百七十七条"},
            {"law": "中华人民共和国价格法", "article": "第十四条"},
            {"law": "中华人民共和国消费者权益保护法", "article": "第五十三条"},
        ],
        "consumer_tips": [
            "订房后截图保存订单和价格，保留付款凭证",
            "遇到酒店毁约先联系平台介入，要求按原价履约或安排同级酒店并补差价",
            "向当地市场监管部门投诉，保留另订高价房的差价凭证",
            "节假日订房选择正规平台，下单前确认售后政策",
        ],
        "evidence_list": ["酒店预订订单截图", "付款凭证", "酒店取消入住的通知记录", "与平台沟通记录", "另订酒店的价格凭证"],
        "privacy_level": "anonymized",
        "anonymization_notes": "当事人以小丁指代，酒店名称已隐去",
        "is_synthetic": False,
        "quality_score": 4,
        "source_language": "zh",
        "collected_at": TODAY,
    },
    {
        "id": "CASE-063",
        "title": "共享充电线归还后一个月被扣199元，消协调解全额退回",
        "source_type": "消协调解",
        "source_org": "珠海市香洲区消费者权益保护委员会",
        "source_url": "https://epaper.oeeee.com/epaper/N/html/2023-03/15/content_4976.htm",
        "published_at": "2023-03-15",
        "region": "广东省珠海市",
        "scenario_tags": ["subscription"],
        "facts": "2022年6月，消费者在酒店扫码借用共享充电线，产品上标明“支付宝扫码免押金使用”，使用时间不超过2小时，归还后收到系统发送的确认通知。7月，消费者发现共享充电线商家通过支付宝收取其199元费用，认为收费不合理，要求退款。珠海市香洲区消费者权益保护委员会接到投诉后及时跟进处理。该案入选珠海市消委会2022年消费维权典型案例。",
        "dispute_focus": "共享充电产品归还后又扣费是否合理；商家未明示扣费规则是否侵害消费者知情权与公平交易权",
        "outcome": "经调查，商家称其共享充电产品与支付宝签订信用免押租借，归还后在账户余额充足时自动扣费。经调解，商家退回消费者199元。",
        "compensation_range": "退回199元",
        "legal_bases": [
            {"law": "中华人民共和国消费者权益保护法", "article": "第八条"},
            {"law": "中华人民共和国消费者权益保护法", "article": "第十条"},
            {"law": "中华人民共和国消费者权益保护法", "article": "第二十六条"},
        ],
        "consumer_tips": [
            "借用共享充电产品前看清计费规则和扣费方式",
            "归还后截图保存归还成功通知",
            "发现异常扣费先联系商家和支付平台，保留扣费记录",
            "协商不成可向消协投诉",
        ],
        "evidence_list": ["扫码借用记录", "归还成功通知截图", "支付宝扣费记录", "与商家沟通记录"],
        "privacy_level": "anonymized",
        "anonymization_notes": "当事人姓名未公开，商家名称已隐去",
        "is_synthetic": False,
        "quality_score": 4,
        "source_language": "zh",
        "collected_at": TODAY,
    },
    {
        "id": "CASE-064",
        "title": "300多元躺椅有裂纹，商家要消费者自付500多元退货运费，消保委调解后商家承担",
        "source_type": "消协调解",
        "source_org": "上海市浦东新区消费者权益保护委员会",
        "source_url": "https://finance.sina.com.cn/jjxw/2025-08-27/doc-infnmkuz7347644.shtml",
        "published_at": "2025-08-27",
        "region": "上海市浦东新区",
        "scenario_tags": ["online_shopping", "product_defect"],
        "facts": "消费者沈先生通过淘宝网店购买一把价值363元的实木躺椅。安装使用时发现躺椅底部一根承重木梁上有一道清晰、深长的裂纹，影响美观且存在安全隐患。沈先生拍照录像联系商家，指出属于产品质量问题，要求退货退款。商家承认产品存在瑕疵，同意退货退款，但要求沈先生自行承担退回躺椅的物流费用，高达507元，理由是“签收即代表认可商品完好”。双方僵持不下，沈先生向浦东新区消保委求助。",
        "dispute_focus": "商品质量问题退货，退货运费应由谁承担；商家“签收即代表认可商品完好”的条款是否有效",
        "outcome": "经消保委沟通调解，商家认识到自身责任，同意承担退货运费。沈先生将躺椅寄回后，收到全额货款363元及507元运费。",
        "compensation_range": "退还货款363元及运费507元",
        "legal_bases": [
            {"law": "中华人民共和国消费者权益保护法", "article": "第二十四条"},
            {"law": "中华人民共和国消费者权益保护法", "article": "第二十六条"},
        ],
        "consumer_tips": [
            "收货后仔细检查，发现质量问题及时拍照录像留存",
            "质量问题退货，退货运费应由商家承担",
            "商家“签收即认可”的格式条款对隐蔽瑕疵无效，可主张无效",
            "保留交易记录和沟通截图，协商不成向消保委求助",
        ],
        "evidence_list": ["商品购买记录", "裂纹照片与视频", "与商家沟通记录", "退货物流凭证"],
        "privacy_level": "anonymized",
        "anonymization_notes": "当事人姓名已脱敏为沈先生，商家名称已隐去",
        "is_synthetic": False,
        "quality_score": 4,
        "source_language": "zh",
        "collected_at": TODAY,
    },
    {
        "id": "CASE-065",
        "title": "闲鱼卖家卖假动漫周边还称不是经营者，法院判退货并三倍赔偿",
        "source_type": "法院判决",
        "source_org": "成都铁路运输第一法院",
        "source_url": "https://c.m.163.com/news/a/LATFPL6K0550E6MO.html",
        "published_at": "2021-12-12",
        "region": "四川省成都市",
        "scenario_tags": ["online_shopping", "product_defect"],
        "facts": "原告使用闲鱼账号向被告向某某的闲鱼账号购买动漫周边产品两个，实付款项415元。收货后发现被告存在欺诈行为，原告起诉要求退款并三倍赔偿。被告辩称闲鱼是二手平台，自己不属于经营者，不应承担惩罚性赔偿责任。",
        "dispute_focus": "闲鱼平台上的卖家是否属于消法规定的经营者；二手平台交易中的欺诈能否主张退一赔三",
        "outcome": "成都铁路运输第一法院互联网法庭审理认为，闲鱼平台本身虽系二手交易平台，但平台性质并非判断被告是否为经营者的根本认定因素；被告在闲鱼平台上架的产品直接面向不特定消费者定价销售，交易行为带有经营目的，应认定其为经营者。判决被告返还原告购物款，并对原告进行三倍赔偿。",
        "compensation_range": "退还购物款415元并三倍赔偿",
        "legal_bases": [
            {"law": "中华人民共和国消费者权益保护法", "article": "第五十五条"},
            {"law": "中华人民共和国民法典", "article": "第五百七十七条"},
            {"law": "中华人民共和国电子商务法", "article": "第三十八条"},
        ],
        "consumer_tips": [
            "二手平台交易前截图保存商品描述和卖家承诺",
            "收货后及时验货，发现问题留存开箱视频和照片",
            "卖家在平台上面向不特定消费者定价销售的，可被认定为经营者",
            "协商不成可向12315投诉或起诉，欺诈可主张退一赔三",
        ],
        "evidence_list": ["闲鱼交易订单", "商品描述与卖家承诺截图", "收货验货照片/视频", "与卖家沟通记录"],
        "privacy_level": "anonymized",
        "anonymization_notes": "当事人姓名未公开，被告以向某某指代",
        "is_synthetic": False,
        "quality_score": 4,
        "source_language": "zh",
        "collected_at": TODAY,
    },
]

# --- append cases ---
with io.open(f"{BASE}/cases.jsonl", "a", encoding="utf-8") as f:
    for c in NEW_CASES:
        f.write(json.dumps(c, ensure_ascii=False) + "\n")

# --- update case_categories.json ---
CAT_NAMES = {
    "home": "家装房产", "auto": "汽车出行", "food": "食品餐饮",
    "apparel": "服饰美妆", "other": "其他消费", "travel": "旅游出行",
    "education": "教育培训",
}
CAT_PRIMARY = {
    "CASE-060": "food", "CASE-061": "other", "CASE-062": "travel",
    "CASE-063": "other", "CASE-064": "home", "CASE-065": "other",
}
with io.open(f"{BASE}/case_categories.json", encoding="utf-8") as f:
    cats = json.load(f)
for cid, key in CAT_PRIMARY.items():
    cats[cid] = {"key": key, "name": CAT_NAMES[key]}
with io.open(f"{BASE}/case_categories.json", "w", encoding="utf-8") as f:
    json.dump(cats, f, ensure_ascii=False, indent=2)
    f.write("\n")

print(f"cases appended: {len(NEW_CASES)}, categories updated: {len(CAT_PRIMARY)}")
print("new ids:", [c['id'] for c in NEW_CASES])
