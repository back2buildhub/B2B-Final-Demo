import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase'

// Called when owner approves a progress update and releases payment
// 1. Validates the release amount
// 2. Calculates 5% platform commission
// 3. Deducts from escrow
// 4. Adds net amount to constructor wallet
// 5. Records all transactions
// 6. Approves the progress update

export async function POST(request: NextRequest) {
  try {
    const { ownerId, escrowId, constructorId, projectId, progressUpdateId, releaseAmount } = await request.json()

    if (!ownerId || !escrowId || !releaseAmount) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 })
    }

    const amount = parseFloat(releaseAmount)
    if (isNaN(amount) || amount <= 0) {
      return NextResponse.json({ error: 'Invalid release amount' }, { status: 400 })
    }

    const admin = createAdminClient()

    // Check escrow balance
    const { data: escrow } = await admin.from('project_escrows').select('*').eq('id', escrowId).single()
    if (!escrow || escrow.remaining_balance < amount) {
      return NextResponse.json({ error: 'Insufficient escrow balance' }, { status: 400 })
    }

    // Calculate commission and net amount
    const commission = Math.round(amount * 0.05)
    const netAmount = amount - commission

    // 1. Update escrow balances
    await admin.from('project_escrows').update({
      released_amount: escrow.released_amount + amount,
      remaining_balance: escrow.remaining_balance - amount,
      platform_fee_collected: (escrow.platform_fee_collected || 0) + commission
    }).eq('id', escrowId)

    // 2. Add net amount to constructor wallet
    const { data: conWallet } = await admin.from('wallets').select('*').eq('user_id', constructorId).single()
    if (conWallet) {
      await admin.from('wallets').update({
        balance: conWallet.balance + netAmount,
        updated_at: new Date().toISOString()
      }).eq('user_id', constructorId)
    }

    // 3. Record transactions
    const txCode1 = 'B2B-TXN-' + Math.floor(10000 + Math.random() * 90000)
    const txCode2 = 'B2B-TXN-' + Math.floor(10000 + Math.random() * 90000)

    await admin.from('wallet_transactions').insert([
      {
        transaction_code: txCode1,
        user_id: ownerId,
        project_id: projectId,
        escrow_id: escrowId,
        amount,
        transaction_type: 'payment_release',
        from_entity: 'project_escrow',
        to_entity: 'constructor_wallet',
        description: `Payment released for progress update`
      },
      {
        transaction_code: txCode2,
        user_id: ownerId,
        project_id: projectId,
        escrow_id: escrowId,
        amount: commission,
        transaction_type: 'platform_fee',
        from_entity: 'project_escrow',
        to_entity: 'back2build_platform',
        description: `5% platform commission`
      }
    ])

    // 4. Approve the progress update
    if (progressUpdateId) {
      await admin.from('progress_updates').update({ status: 'approved' }).eq('id', progressUpdateId)
    }

    return NextResponse.json({ success: true, netAmount, commission })
  } catch (error: any) {
    console.error('Release error:', error)
    return NextResponse.json({ error: error.message || 'Release failed' }, { status: 500 })
  }
}
