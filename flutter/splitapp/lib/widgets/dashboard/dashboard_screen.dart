import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../../services/storage_service.dart';
import '../../services/vision_api_service.dart';
import '../../state/bill_state.dart';
import '../../core/money.dart';
import 'ai_operations_lead.dart';
import '../receipt_art.dart';
import 'ledger_overview.dart';
import 'bill_split_breakdown.dart';
import '../ledger_sheet.dart';
import 'people_panel.dart';
import 'split_summary.dart';
import 'directory_screen.dart';
import '../../services/cloud.dart';
import 'products_table.dart';
import 'quick_actions_sheet.dart';
import 'revenue_overview_card.dart';
import 'settlement_preview.dart';
import 'settlement/print_split.dart';
import 'summary_cards.dart';
import 'user_perspective_bar.dart';
import 'vault/bill_vault_card.dart';
import 'venue_capacity_card.dart';
import '../dialogs/history_dialog.dart';
import '../dialogs/image_vision_dialog.dart';
import '../dialogs/vision/receipt_source_sheet.dart';
import '../dialogs/settings_dialog.dart';
import '../layout/tubik_bottom_nav.dart';
import '../layout/tubik_header.dart';

class DashboardScreen extends StatefulWidget {
  final bool fromWelcome;
  final StorageService storage;
  final BillState state;
  final VisionApiService visionService;

  const DashboardScreen({
    super.key,
    this.fromWelcome = false,
    required this.storage,
    required this.state,
    required this.visionService,
  });

  @override
  State<DashboardScreen> createState() => _DashboardScreenState();
}

class _DashboardScreenState extends State<DashboardScreen> {
  // Starting a new split from Welcome opens the editor. A saved empty
  // bill has the same Home destination as any other restored bill.
  late int _currentTab = widget.fromWelcome && widget.state.bill.people.isEmpty
      ? 2
      : 0;

  void _profileTool(bool vault) {
    showDialog(
      context: context,
      builder: (dialog) => AnimatedBuilder(
        animation: widget.state,
        builder: (_, child) => LedgerSheet(
          title: vault ? 'Receipt vault' : 'Restaurant mode',
          category: vault ? 'SPLITLEDGER  /  STORAGE' : 'SAMPLE OPERATIONS',
          children: vault
              ? [
                  BillVaultCard(
                    state: widget.state,
                    onOpenVision: () {
                      Navigator.pop(dialog);
                      _openVision();
                    },
                  ),
                ]
              : [
                  RevenueOverviewCard(
                    state: widget.state,
                    onOpenHeadPayers: () {
                      Navigator.pop(dialog);
                      _openHeadPayersReconciliation();
                    },
                  ),
                  const SizedBox(height: 16),
                  VenueCapacityCard(state: widget.state),
                ],
        ),
      ),
    );
  }

  int _section = 0;

  void _openHistory() {
    showDialog(
      context: context,
      builder: (ctx) =>
          HistoryDialog(storage: widget.storage, state: widget.state),
    );
  }

  void _openSettings() {
    showDialog(
      context: context,
      builder: (ctx) => SettingsDialog(state: widget.state),
    );
  }

  Future<void> _openVision() async {
    final receipt = await chooseReceipt(context);
    if (!mounted || receipt == null) return;
    await showDialog<void>(
      context: context,
      useSafeArea: false,
      builder: (ctx) => ImageVisionDialog(
        initialReceipt: receipt,
        state: widget.state,
        visionService: widget.visionService,
      ),
    );
  }

  void _openHeadPayersReconciliation() {
    setState(() => _currentTab = 1);
  }

  void _openBreakdownTab() {
    setState(() {
      _currentTab = 2;
      _section = 2;
    });
  }

  void _openAddOptions() {
    showQuickActionsSheet(
      context: context,
      state: widget.state,
      onOpenVision: _openVision,
      onSwitchTab: (tabIndex) => setState(() {
        _currentTab = tabIndex;
        _section = 0;
      }),
      onPeople: () => setState(() => _section = 1),
    );
  }

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: widget.state,
      builder: (context, _) {
        final landscape =
            MediaQuery.sizeOf(context).height < 480 &&
            MediaQuery.sizeOf(context).width > 480;
        final keyboard = MediaQuery.viewInsetsOf(context).bottom > 0;
        final bar = TubikBottomNav(
          currentIndex: _currentTab,
          onTabSelected: (index) => setState(() => _currentTab = index),
          onAddAction: _openAddOptions,
        );
        return AnnotatedRegion<SystemUiOverlayStyle>(
          value: SystemUiOverlayStyle.dark,
          child: Scaffold(
            backgroundColor: paper,
            body: SafeArea(
              minimum: const EdgeInsets.only(top: 3),
              child: Row(
                children: [
                  if (landscape && !keyboard) bar,
                  Expanded(
                    child: Column(
                      children: [
                        if (!keyboard) ...[
                          Padding(
                            padding: EdgeInsets.symmetric(
                              horizontal:
                                  MediaQuery.sizeOf(context).height < 480
                                  ? 10
                                  : 16,
                              vertical: MediaQuery.sizeOf(context).height < 480
                                  ? 0
                                  : 6,
                            ),
                            child: Row(
                              children: [
                                Expanded(
                                  child: TubikAppHeader(
                                    state: widget.state,
                                    onOpenSettings: _openSettings,
                                    onOpenHistory: _openHistory,
                                    onProfileTool: _profileTool,
                                  ),
                                ),
                                if (landscape &&
                                    _currentTab != 0 &&
                                    _currentTab != 3 &&
                                    widget.state.bill.people.isNotEmpty)
                                  Expanded(
                                    child: UserPerspectiveBar(
                                      state: widget.state,
                                    ),
                                  ),
                              ],
                            ),
                          ),

                          // Multi-Login Perspective Quick-Switcher Bar
                          if (_currentTab != 0 &&
                              _currentTab != 3 &&
                              !landscape)
                            UserPerspectiveBar(state: widget.state),
                          const SizedBox(height: 4),
                        ],
                        // Main Content Switching by Active Tab
                        Expanded(
                          child: IndexedStack(
                            index: _currentTab,
                            children: [
                              TickerMode(
                                enabled: _currentTab == 0,
                                child: LedgerOverview(
                                  state: widget.state,
                                  details: _openBreakdownTab,
                                  scan: _openVision,
                                  onPeople: () => setState(() {
                                    _currentTab = 2;
                                    _section = 1;
                                  }),
                                ),
                              ),
                              // TAB 1: SETTLEMENT FLOW & MULTI-PAYER GRAPH
                              SingleChildScrollView(
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 18,
                                  vertical: 8,
                                ),
                                child: Column(
                                  crossAxisAlignment:
                                      CrossAxisAlignment.stretch,
                                  children: [
                                    SettlementPreview(state: widget.state),
                                    const SizedBox(height: 24),
                                  ],
                                ),
                              ),

                              Column(
                                children: [
                                  Padding(
                                    padding: const EdgeInsets.symmetric(
                                      horizontal: 12,
                                    ),
                                    child: Row(
                                      children: [
                                        Expanded(
                                          child: SegmentedButton<int>(
                                            style: ButtonStyle(
                                              backgroundColor:
                                                  WidgetStateProperty.resolveWith(
                                                    (states) =>
                                                        states.contains(
                                                          WidgetState.selected,
                                                        )
                                                        ? ink
                                                        : const Color(
                                                            0xffe9e5dc,
                                                          ),
                                                  ),
                                              foregroundColor:
                                                  WidgetStateProperty.resolveWith(
                                                    (states) =>
                                                        states.contains(
                                                          WidgetState.selected,
                                                        )
                                                        ? paper
                                                        : ink,
                                                  ),
                                            ),
                                            showSelectedIcon: false,
                                            segments: const [
                                              ButtonSegment(
                                                value: 0,
                                                label: Text('Items'),
                                              ),
                                              ButtonSegment(
                                                value: 1,
                                                label: Text('People'),
                                              ),
                                              ButtonSegment(
                                                value: 2,
                                                label: Text('Split'),
                                              ),
                                            ],
                                            selected: {_section},
                                            onSelectionChanged: (selection) =>
                                                setState(
                                                  () => _section =
                                                      selection.first,
                                                ),
                                          ),
                                        ),
                                        if (widget.state.cloudStatus != null)
                                          IconButton(
                                            color: ink,
                                            disabledColor: ink,
                                            tooltip: widget.state.cloudStatus,
                                            icon: Icon(switch (widget
                                                .state
                                                .cloudStatus) {
                                              'Saved' =>
                                                Icons.cloud_done_outlined,
                                              'Saving…' =>
                                                Icons.cloud_upload_outlined,
                                              _ => Icons.cloud_off_outlined,
                                            }),
                                            onPressed:
                                                widget.state.cloudStatus ==
                                                    'Retry sync'
                                                ? widget.state.syncChanges
                                                : null,
                                          ),
                                        PopupMenuButton<String>(
                                          iconColor: ink,
                                          tooltip: 'Bill actions',
                                          onSelected: (action) async {
                                            final state = widget.state;
                                            if (action == 'csv') {
                                              await exportSettlementCsv(
                                                context,
                                                state,
                                              );
                                              return;
                                            }
                                            if (action == 'print') {
                                              await printSplit(
                                                state.bill,
                                                state.currentResult,
                                              );
                                              return;
                                            }
                                            if (action == 'share') {
                                              await copyBreakdownSummaryToClipboard(
                                                context,
                                                bill: state.bill,
                                                preview: state.preview,
                                                nativeShare: true,
                                              );
                                              return;
                                            }
                                            await state.saveNamedDraft();
                                            if (!context.mounted) return;
                                            if (action == 'new') {
                                              state.newBill();
                                              setState(() => _section = 0);
                                            }
                                            ScaffoldMessenger.of(
                                              context,
                                            ).showSnackBar(
                                              const SnackBar(
                                                content: Text(
                                                  'Draft saved to history',
                                                ),
                                              ),
                                            );
                                          },
                                          itemBuilder: (_) => const [
                                            PopupMenuItem(
                                              value: 'save',
                                              child: Text('Save draft'),
                                            ),
                                            PopupMenuItem(
                                              value: 'new',
                                              child: Text(
                                                'Save & start new split',
                                              ),
                                            ),
                                            PopupMenuItem(
                                              value: 'share',
                                              child: Text('Share breakdown'),
                                            ),
                                            PopupMenuItem(
                                              value: 'csv',
                                              child: Text('Export CSV'),
                                            ),
                                            PopupMenuItem(
                                              value: 'print',
                                              child: Text('Print or save PDF'),
                                            ),
                                          ],
                                        ),
                                      ],
                                    ),
                                  ),
                                  Expanded(
                                    child: ListView(
                                      key: ValueKey((
                                        widget.state.bill.id,
                                        _section,
                                      )),
                                      padding: const EdgeInsets.fromLTRB(
                                        14,
                                        10,
                                        14,
                                        32,
                                      ),
                                      children: [
                                        if (_section == 0) ...[
                                          Container(
                                            decoration: BoxDecoration(
                                              color: ink,
                                              borderRadius:
                                                  BorderRadius.circular(24),
                                            ),
                                            padding: const EdgeInsets.fromLTRB(
                                              20,
                                              12,
                                              20,
                                              0,
                                            ),
                                            child: Column(
                                              crossAxisAlignment:
                                                  CrossAxisAlignment.stretch,
                                              children: [
                                                TextFormField(
                                                  initialValue:
                                                      widget.state.bill.name,
                                                  onChanged:
                                                      widget.state.setBillName,
                                                  style: const TextStyle(
                                                    fontFamily: 'LedgerItalic',
                                                    fontSize: 24,
                                                    color: paper,
                                                  ),
                                                  decoration:
                                                      const InputDecoration(
                                                        hintText: 'Bill name',
                                                        hintStyle: TextStyle(
                                                          fontFamily:
                                                              'LedgerItalic',
                                                          fontSize: 23,
                                                          color: paper,
                                                        ),
                                                        suffixIcon: Icon(
                                                          Icons.edit_outlined,
                                                          size: 17,
                                                          color: paper,
                                                        ),
                                                        isDense: true,
                                                        filled: false,
                                                        contentPadding:
                                                            EdgeInsets.zero,
                                                        border:
                                                            InputBorder.none,
                                                        enabledBorder:
                                                            InputBorder.none,
                                                        focusedBorder:
                                                            InputBorder.none,
                                                      ),
                                                ),
                                                Row(
                                                  children: [
                                                    Expanded(
                                                      child: FittedBox(
                                                        alignment: Alignment
                                                            .centerLeft,
                                                        fit: BoxFit.scaleDown,
                                                        child: Text(
                                                          formatMoney(
                                                            widget
                                                                .state
                                                                .preview
                                                                .billTotal,
                                                            widget
                                                                .state
                                                                .bill
                                                                .currency,
                                                          ),
                                                          style:
                                                              const TextStyle(
                                                                color: paper,
                                                                fontSize: 36,
                                                                fontWeight:
                                                                    FontWeight
                                                                        .w800,
                                                                letterSpacing:
                                                                    -1.6,
                                                              ),
                                                        ),
                                                      ),
                                                    ),
                                                    const SizedBox(width: 14),
                                                    const CustomPaint(
                                                      size: Size(78, 56),
                                                      painter: BistroPrint(
                                                        1,
                                                        Color(0xffff946f),
                                                      ),
                                                    ),
                                                  ],
                                                ),
                                                Material(
                                                  color: Colors.transparent,
                                                  child: ExpansionTile(
                                                    tilePadding:
                                                        EdgeInsets.zero,
                                                    visualDensity:
                                                        VisualDensity.compact,
                                                    title: Text(
                                                      'RECEIPT DETAILS',
                                                      style: typewriter
                                                          .copyWith(
                                                            color: const Color(
                                                              0xffcec9bd,
                                                            ),
                                                          ),
                                                    ),
                                                    children: [
                                                      TextFormField(
                                                        initialValue: widget
                                                            .state
                                                            .bill
                                                            .vendor,
                                                        onChanged: widget
                                                            .state
                                                            .setBillVendor,
                                                        decoration:
                                                            const InputDecoration(
                                                              labelText:
                                                                  'Vendor',
                                                            ),
                                                      ),
                                                      TextFormField(
                                                        initialValue: widget
                                                            .state
                                                            .bill
                                                            .date,
                                                        onChanged: widget
                                                            .state
                                                            .setBillDate,
                                                        decoration:
                                                            const InputDecoration(
                                                              labelText: 'Date',
                                                            ),
                                                      ),
                                                      TextFormField(
                                                        initialValue: widget
                                                            .state
                                                            .bill
                                                            .invoiceNumber,
                                                        onChanged: widget
                                                            .state
                                                            .setBillInvoiceNumber,
                                                        decoration:
                                                            const InputDecoration(
                                                              labelText:
                                                                  'Invoice number',
                                                            ),
                                                      ),
                                                    ],
                                                  ),
                                                ),
                                              ],
                                            ),
                                          ),
                                          const SizedBox(height: 14),
                                          ProductsTable(
                                            state: widget.state,
                                            onOpenVision: _openVision,
                                          ),
                                        ] else if (_section == 1) ...[
                                          if (Cloud.instance.signedIn)
                                            OutlinedButton.icon(
                                              style: OutlinedButton.styleFrom(
                                                foregroundColor: ink,
                                              ),
                                              onPressed: () => Navigator.push(
                                                context,
                                                MaterialPageRoute(
                                                  builder: (_) =>
                                                      DirectoryScreen(
                                                        state: widget.state,
                                                      ),
                                                ),
                                              ),
                                              icon: const Icon(
                                                Icons.person_search,
                                              ),
                                              label: const Text(
                                                'Find registered people',
                                              ),
                                            ),
                                          PeoplePanel(state: widget.state),
                                        ] else ...[
                                          FilledButton.icon(
                                            style: FilledButton.styleFrom(
                                              backgroundColor: ink,
                                              foregroundColor: paper,
                                            ),
                                            onPressed: widget.state.calculating
                                                ? null
                                                : widget
                                                      .state
                                                      .calculateFinalSplit,
                                            icon: const Icon(
                                              Icons.calculate_outlined,
                                            ),
                                            label: Text(
                                              widget.state.calculating
                                                  ? 'Calculating…'
                                                  : 'Calculate final split',
                                            ),
                                          ),
                                          const SizedBox(height: 12),
                                          SplitSummary(state: widget.state),
                                          const SizedBox(height: 12),
                                          ExpansionTile(
                                            title: const Text(
                                              'Bill statistics',
                                            ),
                                            children: [
                                              SummaryCards(state: widget.state),
                                            ],
                                          ),
                                          const SizedBox(height: 12),
                                          BillSplitBreakdownWidget(
                                            state: widget.state,
                                          ),
                                        ],
                                      ],
                                    ),
                                  ),
                                ],
                              ),
                              // TAB 3: AI OPERATIONS LEAD
                              AiOperationsLeadWidget(
                                key: ValueKey(widget.state.bill.id),
                                state: widget.state,
                                onScanBill: _openVision,
                                onOpenHeadPayers: _openHeadPayersReconciliation,
                                onOpenBreakdown: _openBreakdownTab,
                              ),
                            ],
                          ),
                        ),

                        if (!landscape && !keyboard) bar,
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
        );
      },
    );
  }
}
